/**
 * Multi-Provider LLM Router
 * Supports: OpenRouter, Groq, GitHub Models, NVIDIA NIM, Gemini
 * Handles provider-specific auth, request/response formats, and fallback chains
 */

// ============================================================================
// Types
// ============================================================================

export type ProviderId = 'openrouter' | 'groq' | 'github' | 'nim' | 'gemini';

export interface ProviderConfig {
  id: ProviderId;
  baseUrl: string;
  apiKey: string;
  model: string;
  supportsStrictJsonSchema: boolean;
  // Optional: custom headers (e.g., for GitHub PAT)
  extraHeaders?: Record<string, string>;
}

export interface LLMRequest {
  systemPrompt?: string;
  userPrompt: string;
  schema?: object;
  temperature?: number;
  maxTokens?: number;
  imageBase64?: string;
  imagesBase64?: string[];
}

export interface LLMResponse<T = any> {
  data: T;
  usedProvider: ProviderId;
  usedModel: string;
  fallbackNotice?: string;
}

export type LLMRetryableErrorCode = 503 | 429 | 400;

export class LLMRouterError extends Error {
  provider: ProviderId;
  model: string;
  statusCode?: number;
  errorType: 'INVALID_KEY' | 'RATE_LIMIT' | 'QUOTA_EXHAUSTED' | 'MALFORMED_JSON' | 'OFFLINE' | 'MODEL_DEPRECATED' | 'GENERIC' | 'PROVIDER_UNAVAILABLE';

  constructor(
    message: string,
    provider: ProviderId,
    model: string,
    errorType: LLMRouterError['errorType'],
    statusCode?: number
  ) {
    super(message);
    this.name = 'LLMRouterError';
    this.provider = provider;
    this.model = model;
    this.errorType = errorType;
    this.statusCode = statusCode;
  }
}

// ============================================================================
// Provider Configurations
// ============================================================================

export const DEFAULT_PROVIDER_CHAIN: ProviderId[] = [
  'openrouter',
  'groq',
  'github',
  'nim',
  'gemini'
];

export const PROVIDER_DEFAULTS: Record<ProviderId, Omit<ProviderConfig, 'apiKey' | 'model'>> = {
  openrouter: {
    id: 'openrouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    supportsStrictJsonSchema: true,
    extraHeaders: {
      'HTTP-Referer': 'https://loomfrog.app',
      'X-Title': 'LoomFrog Brand DNA Guardian'
    }
  },
  groq: {
    id: 'groq',
    baseUrl: 'https://api.groq.com/openai/v1',
    supportsStrictJsonSchema: true
  },
  github: {
    id: 'github',
    baseUrl: 'https://models.inference.ai.azure.com',
    supportsStrictJsonSchema: false, // GitHub Models doesn't support strict schema
    extraHeaders: {}
  },
  nim: {
    id: 'nim',
    baseUrl: 'https://integrate.api.nvidia.com/v1',
    supportsStrictJsonSchema: false, // Many NIM models don't support strict schema
    extraHeaders: {}
  },
  gemini: {
    id: 'gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    supportsStrictJsonSchema: true,
    extraHeaders: {}
  }
};

// ============================================================================
// Schema Transformation: Lowercase (OpenAI) -> Uppercase (Gemini)
// ============================================================================

function transformSchemaToGemini(schema: object): object {
  const transform = (obj: any): any => {
    if (Array.isArray(obj)) {
      return obj.map(transform);
    }
    if (obj && typeof obj === 'object') {
      const result: any = {};
      for (const [key, value] of Object.entries(obj)) {
        const newKey = key.toUpperCase();
        result[newKey] = transform(value);
      }
      return result;
    }
    return obj;
  };
  return transform(schema);
}

// ============================================================================
// OpenAI-style Messages -> Gemini Contents
// ============================================================================

interface OpenAIMessage {
  role: 'system' | 'user' | 'assistant';
  content: string | Array<{ type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } }>;
}

function messagesToGeminiContents(messages: OpenAIMessage[], imageBase64?: string, imagesBase64?: string[]): any[] {
  const contents: any[] = [];
  const allImages = [imageBase64, ...(imagesBase64 || [])].filter(Boolean);

  for (const msg of messages) {
    if (msg.role === 'system') continue; // System instruction handled separately

    const parts: any[] = [];

    // Add images from message content
    if (Array.isArray(msg.content)) {
      for (const part of msg.content) {
        if (part.type === 'text') {
          parts.push({ text: part.text });
        } else if (part.type === 'image_url') {
          const url = part.image_url.url;
          const cleanBase64 = url.replace(/^data:image\/[a-zA-Z0-9.+]+;base64,/, '');
          const mimeMatch = url.match(/^data:(image\/[a-zA-Z0-9.+]+);base64,/);
          const mimeType = mimeMatch ? mimeMatch[1] : 'image/png';
          parts.push({
            inlineData: { mimeType, data: cleanBase64 }
          });
        }
      }
    } else if (typeof msg.content === 'string') {
      parts.push({ text: msg.content });
    }

    // Add standalone images if this is the first user message
    if (msg.role === 'user' && contents.length === 0 && allImages.length > 0) {
      for (const img of allImages) {
        if (!img) continue;
        const cleanBase64 = img.replace(/^data:image\/[a-zA-Z0-9.+]+;base64,/, '');
        const mimeMatch = img.match(/^data:(image\/[a-zA-Z0-9.+]+);base64,/);
        const mimeType = mimeMatch ? mimeMatch[1] : 'image/png';
        parts.unshift({
          inlineData: { mimeType, data: cleanBase64 }
        });
      }
    }

    if (parts.length > 0) {
      contents.push({ role: msg.role === 'assistant' ? 'model' : 'user', parts });
    }
  }

  return contents;
}

// ============================================================================
// Provider-Specific Request Builders
// ============================================================================

function buildOpenAIRequest(config: ProviderConfig, request: LLMRequest, systemInstruction?: string): any {
  const messages: OpenAIMessage[] = [];

  if (systemInstruction) {
    messages.push({ role: 'system', content: systemInstruction });
  }

  const userContent: OpenAIMessage['content'] = request.userPrompt;

  // Handle images in user message
  const allImages = [request.imageBase64, ...(request.imagesBase64 || [])].filter(Boolean);
  if (allImages.length > 0) {
    const contentParts: any[] = [{ type: 'text', text: request.userPrompt }];
    for (const img of allImages) {
      contentParts.push({
        type: 'image_url',
        image_url: { url: img }
      });
    }
    messages.push({ role: 'user', content: contentParts });
  } else {
    messages.push({ role: 'user', content: request.userPrompt });
  }

  const body: any = {
    model: config.model,
    messages,
    temperature: request.temperature ?? 0.2,
    max_tokens: request.maxTokens ?? 4096
  };

  if (request.schema && config.supportsStrictJsonSchema) {
    body.response_format = {
      type: 'json_schema',
      json_schema: {
        name: 'response',
        strict: true,
        schema: request.schema
      }
    };
  } else if (request.schema) {
    // Fallback: json_object + prompt-guided JSON
    body.response_format = { type: 'json_object' };
  }

  return body;
}

function buildGeminiRequest(config: ProviderConfig, request: LLMRequest, systemInstruction?: string): any {
  const messages: OpenAIMessage[] = [];
  if (systemInstruction) {
    messages.push({ role: 'system', content: systemInstruction });
  }
  messages.push({ role: 'user', content: request.userPrompt });

  const contents = messagesToGeminiContents(messages, request.imageBase64, request.imagesBase64);

  const body: any = {
    contents,
    generationConfig: {
      temperature: request.temperature ?? 0.2,
      topP: 0.95,
      responseMimeType: 'application/json',
      maxOutputTokens: request.maxTokens ?? 4096
    }
  };

  if (systemInstruction) {
    body.systemInstruction = { parts: [{ text: systemInstruction }] };
  }

  if (request.schema) {
    body.generationConfig.responseSchema = transformSchemaToGemini(request.schema);
  }

  return body;
}

// ============================================================================
// Provider Call Functions
// ============================================================================

async function callProvider(
  config: ProviderConfig,
  request: LLMRequest,
  systemInstruction?: string
): Promise<{ data: any; rawResponse: Response }> {
  const isGemini = config.id === 'gemini';
  const endpoint = isGemini
    ? `${config.baseUrl}/models/${config.model}:generateContent`
    : `${config.baseUrl}/chat/completions`;

  const body = isGemini
    ? buildGeminiRequest(config, request, systemInstruction)
    : buildOpenAIRequest(config, request, systemInstruction);

  const headers: Record<string, string> = {
    'Content-Type': 'application/json'
  };

  // Auth headers
  if (config.id === 'gemini') {
    headers['x-goog-api-key'] = config.apiKey;
  } else if (config.id === 'github') {
    // GitHub Models uses PAT as Bearer token
    headers['Authorization'] = `Bearer ${config.apiKey}`;
  } else {
    headers['Authorization'] = `Bearer ${config.apiKey}`;
  }

  // Extra headers
  if (config.extraHeaders) {
    Object.assign(headers, config.extraHeaders);
  }

  const response = await fetch(endpoint, {
    method: 'POST',
    headers,
    body: JSON.stringify(body)
  });

  const responseData = await response.json().catch(() => ({}));

  return { data: responseData, rawResponse: response };
}

function parseProviderResponse(config: ProviderConfig, responseData: any): any {
  if (config.id === 'gemini') {
    const parts = responseData.candidates?.[0]?.content?.parts;
    const textPart = Array.isArray(parts) ? parts.find((p: any) => typeof p?.text === 'string') : null;
    const rawText = textPart?.text || parts?.[0]?.text;
    if (!rawText) throw new Error('Empty response from Gemini');
    const cleanedText = rawText.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
    return JSON.parse(cleanedText);
  }

  // OpenAI-compatible providers
  const content = responseData.choices?.[0]?.message?.content;
  if (!content) throw new Error('Empty response from provider');
  const cleanedText = content.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  return JSON.parse(cleanedText);
}

function classifyError(config: ProviderConfig, response: Response, errorData: any): LLMRouterError {
  const status = response.status;
  const message = errorData?.error?.message || errorData?.message || response.statusText || `HTTP ${status}`;

  // Provider-specific error classification
  if (status === 401 || status === 403) {
    return new LLMRouterError(
      `Invalid API key for ${config.id}`,
      config.id,
      config.model,
      'INVALID_KEY',
      status
    );
  }

  if (status === 429) {
    return new LLMRouterError(
      `Rate limited by ${config.id}`,
      config.id,
      config.model,
      'RATE_LIMIT',
      status
    );
  }

  if (status === 503) {
    return new LLMRouterError(
      `${config.id} service unavailable`,
      config.id,
      config.model,
      'PROVIDER_UNAVAILABLE',
      status
    );
  }

  if (status === 400) {
    // Check if it's a schema validation error (not retryable for strict schema)
    if (config.supportsStrictJsonSchema && message.toLowerCase().includes('schema')) {
      return new LLMRouterError(
        `Schema validation error: ${message}`,
        config.id,
        config.model,
        'MALFORMED_JSON',
        status
      );
    }
    // For non-strict providers, 400 might be retryable (e.g., model overload)
    return new LLMRouterError(
      `Bad request: ${message}`,
      config.id,
      config.model,
      'GENERIC',
      status
    );
  }

  if (status === 404) {
    return new LLMRouterError(
      `Model not found: ${config.model}`,
      config.id,
      config.model,
      'MODEL_DEPRECATED',
      status
    );
  }

  if (status >= 500) {
    return new LLMRouterError(
      `Provider error (${status}): ${message}`,
      config.id,
      config.model,
      'PROVIDER_UNAVAILABLE',
      status
    );
  }

  return new LLMRouterError(
    `Unknown error from ${config.id}: ${message}`,
    config.id,
    config.model,
    'GENERIC',
    status
  );
}

function isRetryableError(error: LLMRouterError): boolean {
  const retryableCodes: LLMRetryableErrorCode[] = [503, 429];
  // 400 is retryable only for non-strict-schema providers (model overload, not schema error)
  if (error.statusCode === 400 && error.errorType !== 'MALFORMED_JSON') return true;
  return retryableCodes.includes(error.statusCode as LLMRetryableErrorCode);
}

// ============================================================================
// Main Router Class
// ============================================================================

export class LLMRouter {
  private providers: ProviderConfig[];
  private onStatusUpdate?: (status: string) => void;

  constructor(
    providerConfigs: ProviderConfig[],
    onStatusUpdate?: (status: string) => void
  ) {
    // Filter out providers without API keys
    this.providers = providerConfigs.filter(p => p.apiKey && p.apiKey.trim().length > 0);
    this.onStatusUpdate = onStatusUpdate;
  }

  static fromEnv(env: Record<string, string>, onStatusUpdate?: (status: string) => void): LLMRouter {
    const configs: ProviderConfig[] = [
      { id: 'openrouter', ...PROVIDER_DEFAULTS.openrouter, apiKey: env.OPENROUTER_API_KEY || '', model: env.OPENROUTER_MODEL || 'openai/gpt-4o-mini' },
      { id: 'groq', ...PROVIDER_DEFAULTS.groq, apiKey: env.GROQ_API_KEY || '', model: env.GROQ_MODEL || 'llama-3.3-70b-versatile' },
      { id: 'github', ...PROVIDER_DEFAULTS.github, apiKey: env.GITHUB_TOKEN || '', model: env.GITHUB_MODEL || 'gpt-4o' },
      { id: 'nim', ...PROVIDER_DEFAULTS.nim, apiKey: env.NVIDIA_API_KEY || '', model: env.NVIDIA_MODEL || 'meta/llama-3.1-70b-instruct' },
      { id: 'gemini', ...PROVIDER_DEFAULTS.gemini, apiKey: env.GEMINI_API_KEY || '', model: env.GEMINI_MODEL || 'gemini-3.6-flash' }
    ];
    return new LLMRouter(configs, onStatusUpdate);
  }

  async call<T = any>(request: LLMRequest, systemInstruction?: string): Promise<LLMResponse<T>> {
    if (this.providers.length === 0) {
      throw new LLMRouterError(
        'No providers configured with valid API keys',
        'gemini', // dummy
        '',
        'INVALID_KEY'
      );
    }

    const failureHistory: Array<{ provider: ProviderId; model: string; error: string; status?: number }> = [];

    for (let i = 0; i < this.providers.length; i++) {
      const config = this.providers[i];
      const isLastProvider = i === this.providers.length - 1;

      try {
        this.onStatusUpdate?.(`Calling ${config.id} (${config.model})...`);

        const { data: responseData, rawResponse } = await callProvider(config, request, systemInstruction);

        if (!rawResponse.ok) {
          const error = classifyError(config, rawResponse, responseData);
          failureHistory.push({ provider: config.id, model: config.model, error: error.message, status: error.statusCode });

          if (isRetryableError(error) && !isLastProvider) {
            const nextConfig = this.providers[i + 1];
            const notice = `${config.id} (${config.model}) failed: ${error.errorType} (${error.statusCode}). Falling back to ${nextConfig.id}...`;
            this.onStatusUpdate?.(notice);
            console.warn(`[LLM Router Fallback] ${notice}`);
            continue;
          }

          // Non-retryable or last provider
          throw error;
        }

        // Success
        const parsedData = parseProviderResponse(config, responseData);

        const fallbackNotice = i > 0
          ? `Note: Initial provider(s) unavailable, request completed via ${config.id} (${config.model}).`
          : undefined;

        return {
          data: parsedData,
          usedProvider: config.id,
          usedModel: config.model,
          fallbackNotice
        };

      } catch (err: any) {
        if (err instanceof LLMRouterError) {
          // Check if we should retry
          if (isRetryableError(err) && !isLastProvider) {
            failureHistory.push({ provider: config.id, model: config.model, error: err.message, status: err.statusCode });
            const nextConfig = this.providers[i + 1];
            const notice = `${config.id} (${config.model}) error: ${err.errorType}. Falling back to ${nextConfig.id}...`;
            this.onStatusUpdate?.(notice);
            console.warn(`[LLM Router Fallback] ${notice}`, err);
            continue;
          }
          throw err;
        }

        // Network or unexpected error
        const errMsg = err?.message || 'Network error';
        failureHistory.push({ provider: config.id, model: config.model, error: errMsg });

        if (!isLastProvider) {
          const nextConfig = this.providers[i + 1];
          const notice = `${config.id} (${config.model}) network error. Falling back to ${nextConfig.id}...`;
          this.onStatusUpdate?.(notice);
          console.warn(`[LLM Router Fallback] ${notice}`, err);
          continue;
        }

        throw new LLMRouterError(
          `All providers failed. Last error from ${config.id}: ${errMsg}`,
          config.id,
          config.model,
          'GENERIC'
        );
      }
    }

    // Should not reach here
    throw new LLMRouterError(
      `All ${this.providers.length} providers exhausted`,
      'gemini',
      '',
      'GENERIC'
    );
  }
}

// ============================================================================
// Convenience function for simple usage
// ============================================================================

export async function callLLM<T = any>(
  providerConfigs: ProviderConfig[],
  request: LLMRequest,
  systemInstruction?: string,
  onStatusUpdate?: (status: string) => void
): Promise<LLMResponse<T>> {
  const router = new LLMRouter(providerConfigs, onStatusUpdate);
  return router.call<T>(request, systemInstruction);
}