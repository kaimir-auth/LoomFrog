import React, { useState, useEffect } from 'react';
import { Key, Shield, CheckCircle2, X, Eye, EyeOff, Sparkles, ExternalLink } from 'lucide-react';
import { useKeyContext } from '../context/KeyContext';
import { ProviderId } from '../services/llmRouter';

interface ProviderOption {
  id: ProviderId;
  label: string;
  placeholder: string;
  url: string;
}

const PROVIDERS: ProviderOption[] = [
  {
    id: 'openrouter',
    label: 'OpenRouter',
    placeholder: 'sk-or-v1-...',
    url: 'https://openrouter.ai/keys'
  },
  {
    id: 'groq',
    label: 'Groq',
    placeholder: 'gsk_...',
    url: 'https://console.groq.com/keys'
  },
  {
    id: 'github',
    label: 'GitHub Models',
    placeholder: 'ghp_... or github_pat_...',
    url: 'https://github.com/settings/tokens'
  },
  {
    id: 'nim',
    label: 'NVIDIA NIM',
    placeholder: 'nvapi-...',
    url: 'https://build.nvidia.com/explore/discover'
  },
  {
    id: 'gemini',
    label: 'Gemini',
    placeholder: 'AIzaSy...',
    url: 'https://aistudio.google.com/app/apikey'
  }
];

function detectProviderFromKey(key: string): ProviderId | null {
  const trimmed = key.trim();
  if (trimmed.startsWith('sk-or-v1')) {
    return 'openrouter';
  }
  if (trimmed.startsWith('AIzaSy')) {
    return 'gemini';
  }
  if (trimmed.startsWith('gsk_')) {
    return 'groq';
  }
  if (trimmed.startsWith('ghp_') || trimmed.startsWith('github_pat_')) {
    return 'github';
  }
  if (trimmed.startsWith('nvapi-')) {
    return 'nim';
  }
  return null;
}

export const KeyModal: React.FC = () => {
  const {
    apiKey,
    setApiKey,
    clearApiKey,
    hasApiKey,
    isKeyModalOpen,
    setIsKeyModalOpen,
    setIsDemoMode,
    setIsApiKeySuccessModalOpen,
    selectedProvider,
    setSelectedProvider
  } = useKeyContext();

  const [inputKey, setInputKey] = useState(apiKey);
  const [showKey, setShowKey] = useState(false);
  const [isSavedFlash, setIsSavedFlash] = useState(false);
  const [hasSelectedProvider, setHasSelectedProvider] = useState(false);

  useEffect(() => {
    if (isKeyModalOpen) {
      setInputKey(apiKey);
      setHasSelectedProvider(Boolean(apiKey));
    }
  }, [isKeyModalOpen, apiKey]);

  if (!isKeyModalOpen) return null;

  const activeProvider = PROVIDERS.find((p) => p.id === selectedProvider) || PROVIDERS[0];

  const handleKeyChange = (value: string) => {
    setInputKey(value);
    const detected = detectProviderFromKey(value);
    if (detected) {
      setSelectedProvider(detected);
      setHasSelectedProvider(true);
    }
  };

  const handleSelectProvider = (providerId: ProviderId) => {
    setSelectedProvider(providerId);
    setHasSelectedProvider(true);
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = inputKey.trim();
    if (trimmed) {
      const detected = detectProviderFromKey(trimmed);
      setSelectedProvider(detected ?? selectedProvider);
      setApiKey(trimmed);
      setIsDemoMode(false); // Switch to live mode when key is provided
      setIsSavedFlash(true);
      setTimeout(() => {
        setIsSavedFlash(false);
        setIsKeyModalOpen(false);
        setIsApiKeySuccessModalOpen(true);
      }, 500);
    }
  };

  const handleClear = () => {
    setInputKey('');
    setHasSelectedProvider(false);
    clearApiKey();
    setIsDemoMode(true);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md animate-fade-in">
      <div className="relative w-full max-w-lg rounded-3xl neo-liquid-panel bg-[#030818] border border-cyan-500/30 shadow-[0_20px_70px_rgba(0,0,0,0.9)] overflow-hidden">
        {/* Top Header */}
        <div className="flex items-center justify-between p-5 border-b border-cyan-500/20 bg-[#030818]/80">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-2xl bg-gradient-to-br from-cyan-500/20 to-teal-500/10 border border-cyan-500/30 text-cyan-400 shadow-md">
              <Key className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-white font-lexend">API Key Settings &amp; Security</h2>
              <p className="text-xs text-slate-400">100% In-Memory Client-Side Security</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setIsKeyModalOpen(false)}
            aria-label="Close API key settings"
            className="p-2 rounded-xl text-slate-400 hover:text-white hover:bg-white/[0.08] transition-all cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Security Notice */}
        <div className="p-6 space-y-5">
          <div className="p-4 rounded-2xl bg-gradient-to-r from-teal-950/40 to-cyan-950/30 border border-teal-500/30 text-xs space-y-2">
            <div className="flex items-center gap-2 text-teal-300 font-bold uppercase tracking-wider text-[11px] font-mono">
              <Shield className="w-4 h-4 text-teal-400" />
              <span>Hard Security Boundary: 100% In-Memory Only</span>
            </div>
            <p className="text-slate-300 leading-relaxed">
              Your API key is maintained <strong className="text-white">strictly in browser runtime memory</strong> (React state). It is never written to disk, <code className="bg-black/40 px-1.5 py-0.5 rounded text-cyan-300 font-mono">localStorage</code>, or cookies. Closing or reloading this tab purges the key immediately.
            </p>
          </div>

          <form onSubmit={handleSave} className="space-y-4">
            {/* Main API Key Input */}
            <div>
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <label htmlFor="loomfrog-api-key-input" className="text-xs font-semibold text-slate-300">
                  API Key
                </label>
                <a
                  href={activeProvider.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-sky-400 hover:text-sky-300 inline-flex items-center gap-1 font-mono text-[11px] transition-colors whitespace-nowrap shrink-0"
                >
                  <span>Get key from {activeProvider.label}</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              </div>

              <div className="relative">
                <input
                  id="loomfrog-api-key-input"
                  type={showKey ? 'text' : 'password'}
                  value={inputKey}
                  onChange={(e) => handleKeyChange(e.target.value)}
                  placeholder={hasSelectedProvider ? activeProvider.placeholder : 'Paste your API key here...'}
                  className="w-full px-4 py-3 rounded-2xl neo-liquid-input text-xs text-white placeholder-slate-500 font-mono pr-12 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowKey(!showKey)}
                  aria-label={showKey ? 'Hide API key' : 'Show API key'}
                  className="absolute right-3 top-1/2 -translate-y-1/2 p-1.5 text-slate-400 hover:text-slate-200 cursor-pointer transition-colors"
                >
                  {showKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4 text-cyan-400" />}
                </button>
              </div>

              <p className="mt-2 text-xs text-slate-400">
                Don&apos;t have a key? Select your provider below.
              </p>
            </div>

            {/* Provider Selector Row */}
            <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Select API provider">
              {PROVIDERS.map((provider) => {
                const isActive = selectedProvider === provider.id;
                return (
                  <button
                    key={provider.id}
                    type="button"
                    onClick={() => handleSelectProvider(provider.id)}
                    aria-pressed={isActive}
                    className={`px-3 py-1.5 rounded-xl text-xs font-semibold border transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                      isActive
                        ? 'bg-cyan-500/20 text-cyan-200 border-cyan-400 shadow-[0_0_14px_rgba(6,182,212,0.28)]'
                        : 'bg-[#030818]/80 text-slate-400 border-cyan-500/20 hover:text-white hover:border-cyan-400/50 hover:bg-white/[0.05]'
                    }`}
                  >
                    {provider.label}
                  </button>
                );
              })}
            </div>

            {/* Actions */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-cyan-500/20">
              {hasApiKey ? (
                <button
                  type="button"
                  onClick={handleClear}
                  className="px-3 py-2 rounded-xl text-xs font-semibold text-rose-400 hover:bg-rose-500/10 transition-all cursor-pointer whitespace-nowrap shrink-0"
                >
                  Clear Memory Key
                </button>
              ) : (
                <span className="text-xs text-slate-500">No key in memory</span>
              )}

              <div className="flex items-center gap-2.5 ml-auto">
                <button
                  type="button"
                  onClick={() => {
                    setIsDemoMode(true);
                    setIsKeyModalOpen(false);
                  }}
                  className="px-4 py-2.5 rounded-xl text-xs font-semibold text-slate-300 hover:bg-white/[0.08] border border-cyan-500/20 transition-all cursor-pointer whitespace-nowrap shrink-0"
                >
                  Use Demo Mode
                </button>
                <button
                  type="submit"
                  disabled={!inputKey.trim()}
                  className={`inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-xs font-bold text-white transition-all cursor-pointer shadow-lg shadow-cyan-500/30 whitespace-nowrap shrink-0 ${
                    isSavedFlash
                      ? 'bg-teal-600'
                      : 'neo-liquid-btn-primary disabled:opacity-50 disabled:pointer-events-none'
                  }`}
                >
                  {isSavedFlash ? (
                    <>
                      <CheckCircle2 className="w-4 h-4" />
                      Saved in Memory
                    </>
                  ) : (
                    <>
                      <Sparkles className="w-4 h-4 text-cyan-200" />
                      Save Key in Memory
                    </>
                  )}
                </button>
              </div>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
};
