import React, { useEffect, useRef, useState } from 'react';
import './ai.css';

type Message = { role: 'user' | 'assistant'; content: string };
type Context = {
  projectId: string;
  file: string;
  source: string;
  engine: string;
  language: string;
  output: string;
  log: string;
  selectedSource?: string;
};
type Props = {
  context: Context | null;
  onApply: (source: string) => void;
  beforeApplyFiles?: (paths: string[]) => Promise<void>;
  onAppliedFiles?: (paths: string[]) => void | Promise<void>;
  onClose: () => void;
};
type Edit = { path: string; content: string };
type ReviewedEdit = Edit & { original: string | null; displayOriginal: string | null };
type Proposal = {
  projectId: string;
  file: string;
  engine: string;
  original: string;
  edits: ReviewedEdit[];
  draft: boolean;
};
type ProviderMode = 'local' | 'external';
type ProviderKind = 'ollama' | 'openai-compatible' | 'openai-responses' | 'anthropic';
export type ProviderConfig = {
  mode: ProviderMode;
  kind: ProviderKind;
  base_url: string;
  model: string;
  temperature: number;
  max_tokens: number;
};
type PublicProfile = ProviderConfig & {
  connection_id: string;
  has_api_key: boolean;
  key_storage: 'none' | 'session' | 'encrypted';
};
type ProviderResponse = PublicProfile & {
  remember_available: boolean;
  profiles: Record<ProviderMode, PublicProfile>;
};
const defaultProfiles: Record<ProviderMode, ProviderConfig> = {
  local: {
    mode: 'local',
    kind: 'ollama',
    base_url: 'http://127.0.0.1:11434',
    model: '',
    temperature: 0.4,
    max_tokens: 8192,
  },
  external: {
    mode: 'external',
    kind: 'openai-responses',
    base_url: 'https://api.openai.com/v1',
    model: '',
    temperature: 0.4,
    max_tokens: 8192,
  },
};
export const providerPresets = {
  openai: { name: 'OpenAI', kind: 'openai-responses', base_url: 'https://api.openai.com/v1' },
  anthropic: { name: 'Anthropic', kind: 'anthropic', base_url: 'https://api.anthropic.com/v1' },
  gemini: {
    name: 'Google Gemini',
    kind: 'openai-compatible',
    base_url: 'https://generativelanguage.googleapis.com/v1beta/openai',
  },
} satisfies Record<string, { name: string; kind: ProviderKind; base_url: string }>;

export function connectionIdentity(
  config: Pick<ProviderConfig, 'mode' | 'kind' | 'base_url'>,
): string {
  return `${config.mode}\n${config.kind}\n${config.base_url.trim().replace(/\/+$/, '')}`;
}

export function sameConnectionSettings(a: ProviderConfig, b: ProviderConfig): boolean {
  return (
    connectionIdentity(a) === connectionIdentity(b) &&
    a.model === b.model &&
    a.temperature === b.temperature &&
    a.max_tokens === b.max_tokens
  );
}

export function providerDestination(endpoint: string): string {
  try {
    return new URL(endpoint).host;
  } catch {
    return '';
  }
}

function profileConfig(profile: ProviderConfig): ProviderConfig {
  return {
    mode: profile.mode,
    kind: profile.kind,
    base_url: profile.base_url,
    model: profile.model,
    temperature: profile.temperature,
    max_tokens: profile.max_tokens,
  };
}

function selectedPreset(config: ProviderConfig): string {
  return (
    Object.entries(providerPresets).find(
      ([, preset]) =>
        config.kind === preset.kind && config.base_url.replace(/\/+$/, '') === preset.base_url,
    )?.[0] || 'custom'
  );
}
type Intent = 'chat' | 'generate' | 'explain' | 'debug' | 'starter';

export function proposedCode(answer: string): string | null {
  const blocks = [...answer.matchAll(/(?:^|\n)```[^\n`]*\r?\n([\s\S]*?)\r?\n```(?=\s|$)/g)];
  return blocks.length === 1 ? blocks[0][1] : null;
}

export function proposedEdits(answer: string): Edit[] | null {
  const code = proposedCode(answer) ?? answer.trim();
  let value: unknown;
  try {
    value = JSON.parse(code);
  } catch {
    return null;
  }
  if (!value || typeof value !== 'object' || !('edits' in value)) return null;
  const edits = value.edits;
  if (!Array.isArray(edits) || edits.length < 1 || edits.length > 12)
    throw new Error('The proposal must contain between 1 and 12 file edits.');
  const seen = new Set<string>();
  return edits.map((edit: unknown) => {
    if (
      !edit ||
      typeof edit !== 'object' ||
      !('path' in edit) ||
      !('content' in edit) ||
      typeof edit.path !== 'string' ||
      typeof edit.content !== 'string'
    )
      throw new Error('Each edit needs a path and text content.');
    let path = edit.path;
    while (path.startsWith('./')) path = path.slice(2);
    const parts = path.split('/');
    if (
      !path ||
      path.length > 500 ||
      /[\\:]/.test(path) ||
      [...path].some((character) => character.charCodeAt(0) < 32) ||
      parts.some(
        (part) =>
          !part ||
          part.startsWith('.') ||
          /[. ]$/.test(part) ||
          /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part),
      )
    )
      throw new Error('The proposal contains an invalid project-relative file path.');
    const normalized = path.toLowerCase();
    if (seen.has(normalized)) throw new Error('The proposal repeats a file path.');
    if (edit.content.length > 100_000)
      throw new Error('A proposed file exceeds 100,000 characters.');
    seen.add(normalized);
    return { path, content: edit.content };
  });
}

export function requestError(data: unknown, status: number): string {
  const detail = data && typeof data === 'object' && 'detail' in data ? data.detail : null;
  if (typeof detail === 'string' && detail.trim()) return detail.slice(0, 2000);
  if (Array.isArray(detail)) {
    const reasons = detail
      .flatMap((item: unknown) =>
        item && typeof item === 'object' && 'msg' in item && typeof item.msg === 'string'
          ? [item.msg]
          : [],
      )
      .slice(0, 6);
    if (reasons.length) return reasons.join(' ').slice(0, 2000);
  }
  return `Request failed (${status}).`;
}

async function responseError(response: Response): Promise<Error> {
  const data: unknown = await response.json().catch(() => null);
  return new Error(requestError(data, response.status));
}

async function jsonRequest<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch('/api' + url, init);
  if (!response.ok) throw await responseError(response);
  return response.json() as Promise<T>;
}

async function contextFilePaths(projectId: string): Promise<string[]> {
  const tree = await jsonRequest<{ files: { path: string; kind: string }[] }>(
    `/projects/${projectId}/file-tree`,
  );
  return tree.files.filter((file) => file.kind === 'text').map((file) => file.path);
}

export default function AIPanel({
  context,
  onApply,
  beforeApplyFiles,
  onAppliedFiles,
  onClose,
}: Props) {
  const [models, setModels] = useState<string[]>([]),
    [model, setModel] = useState('');
  const [available, setAvailable] = useState<boolean | null>(null),
    [messages, setMessages] = useState<Message[]>([]);
  const [prompt, setPrompt] = useState(''),
    [intent, setIntent] = useState<Intent>('chat');
  const [includeSource, setIncludeSource] = useState(true),
    [includeLog, setIncludeLog] = useState(false),
    [includeSelection, setIncludeSelection] = useState(false);
  const [paths, setPaths] = useState<string[]>([]),
    [relevant, setRelevant] = useState<string[]>([]);
  const [busy, setBusy] = useState(false),
    [applying, setApplying] = useState(false),
    [error, setError] = useState('');
  const [notice, setNotice] = useState(''),
    [proposal, setProposal] = useState<Proposal | null>(null);
  const [mode, setMode] = useState<ProviderMode>('local');
  const [drafts, setDrafts] = useState(defaultProfiles);
  const [savedProvider, setSavedProvider] = useState<ProviderResponse | null>(null);
  const [apiKey, setApiKey] = useState(''),
    [rememberKey, setRememberKey] = useState(false);
  const [providerOpen, setProviderOpen] = useState(false);
  const [modelError, setModelError] = useState('');
  const [modelLists, setModelLists] = useState<Record<ProviderMode, string[]>>({
    local: [],
    external: [],
  });
  const config = drafts[mode];
  const [providerLoading, setProviderLoading] = useState(true),
    [providerSaving, setProviderSaving] = useState(false);
  const request = useRef<AbortController | null>(null),
    sequence = useRef(0);
  const latestContext = useRef(context);
  latestContext.current = context;
  const projectId = context?.projectId;
  const working = busy || applying || providerSaving;
  const unsavedConnection =
    !savedProvider || !sameConnectionSettings(config, savedProvider) || !!apiKey || rememberKey;
  const savedProfile = savedProvider?.profiles[mode];
  const keyConnected =
    !!savedProfile &&
    savedProfile.has_api_key &&
    connectionIdentity(config) === connectionIdentity(savedProfile);
  const latestConnection = useRef(config);
  latestConnection.current = config;
  const modelsRequest = useRef(0);

  const setConfig = (next: ProviderConfig) => {
    if (connectionIdentity(next) !== connectionIdentity(config)) {
      setApiKey('');
      setRememberKey(false);
    }
    setDrafts((current) => ({ ...current, [next.mode]: next }));
  };

  const switchMode = (next: ProviderMode) => {
    if (next === mode) return;
    setMode(next);
    setApiKey('');
    setRememberKey(false);
    setProviderOpen(true);
    setError('');
    setNotice('');
    setModel(drafts[next].model || modelLists[next][0] || '');
    setModels(modelLists[next]);
  };

  const refreshModels = async (profile: ProviderConfig & { connection_id?: string }) => {
    const id = ++modelsRequest.current;
    try {
      const data = await jsonRequest<{
        available: boolean;
        models: string[];
        error?: string;
        connection_id?: string;
      }>('/ai/models');
      if (id !== modelsRequest.current) return;
      if (
        data.connection_id &&
        profile.connection_id &&
        data.connection_id !== profile.connection_id
      )
        throw new Error(
          'The active AI connection changed. Reload connection settings before sending.',
        );
      setModelLists((current) => ({ ...current, [profile.mode]: data.models }));
      if (connectionIdentity(latestConnection.current) !== connectionIdentity(profile)) return;
      setAvailable(data.available);
      setModels(data.models);
      setModelError(data.error || '');
      if (profile.mode === 'local')
        setModel((current) =>
          data.models.includes(current)
            ? current
            : data.models.includes(profile.model)
              ? profile.model
              : data.models[0] || '',
        );
    } catch (reason) {
      if (
        id !== modelsRequest.current ||
        connectionIdentity(latestConnection.current) !== connectionIdentity(profile)
      )
        return;
      setAvailable(false);
      setModels([]);
      setModelError(reason instanceof Error ? reason.message : String(reason));
      if (profile.mode === 'local') setModel('');
    }
  };
  const loadProvider = async () => {
    setProviderLoading(true);
    try {
      const data = await jsonRequest<ProviderResponse>('/ai/provider');
      setSavedProvider(data);
      setDrafts({
        local: profileConfig(data.profiles.local),
        external: profileConfig(data.profiles.external),
      });
      setMode(data.mode);
      setModel(data.model);
      setApiKey('');
      setRememberKey(false);
      setMessages([]);
      setProposal(null);
      setError('');
      latestConnection.current = data;
      void refreshModels(data);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setProviderLoading(false);
    }
  };
  useEffect(() => {
    void loadProvider();
    return () => {
      request.current?.abort();
    };
    // Connection settings load once; subsequent reloads are explicit user actions.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    sequence.current++;
    request.current?.abort();
    setBusy(false);
    setMessages([]);
    setProposal(null);
    setError('');
    setNotice('');
  }, [context?.projectId, context?.file, context?.engine]);
  useEffect(() => {
    let active = true;
    setPaths([]);
    setRelevant([]);
    if (projectId)
      void contextFilePaths(projectId)
        .then((files) => {
          if (active) setPaths(files);
        })
        .catch(() => {});
    return () => {
      active = false;
    };
  }, [projectId]);

  const saveProvider = async (clearKey = false) => {
    if (working || providerLoading) return;
    setProviderSaving(true);
    try {
      setError('');
      setNotice('');
      const data = await jsonRequest<ProviderResponse>('/ai/provider', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'X-Studio-Request': '1' },
        body: JSON.stringify({
          ...config,
          model: config.mode === 'local' ? model : config.model,
          ...(apiKey.trim() ? { api_key: apiKey.trim() } : {}),
          remember_key: rememberKey,
          clear_api_key: clearKey,
        }),
      });
      setSavedProvider(data);
      setDrafts((current) => ({ ...current, [data.mode]: profileConfig(data) }));
      setModel(data.model);
      latestConnection.current = data;
      setMessages([]);
      setProposal(null);
      void refreshModels(data);
      setNotice(
        clearKey
          ? 'API key forgotten for this connection.'
          : `${data.mode === 'local' ? 'Local' : 'External'} connection saved. Conversation cleared; your prompt and context selections were kept.`,
      );
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setApiKey('');
      setRememberKey(false);
      setProviderSaving(false);
    }
  };

  const send = async () => {
    if (
      !prompt.trim() ||
      !model.trim() ||
      working ||
      providerLoading ||
      unsavedConnection ||
      (mode === 'external' && !keyConnected)
    )
      return;
    const current = context ? { ...context } : null;
    const submitted = prompt.trim();
    const next = [
      ...messages.filter((message) => message.content.trim()),
      { role: 'user' as const, content: submitted },
    ].slice(-19);
    const controller = new AbortController();
    request.current = controller;
    const id = ++sequence.current;
    setError('');
    setNotice('');
    setProposal(null);
    setBusy(true);
    let answer = '',
      completed = false;
    try {
      if (includeSource && current && current.source.length > 100_000)
        throw new Error('Exclude the active file; it exceeds 100,000 characters.');
      if (includeSelection && (current?.selectedSource?.length || 0) > 30_000)
        throw new Error('The selected source exceeds 30,000 characters.');
      const originals = new Map<string, string>();
      let existingPaths: string[] = [];
      if (current) {
        existingPaths = await jsonRequest<string[]>(`/projects/${current.projectId}/files`, {
          signal: controller.signal,
        });
        const requested = [...new Set([current.file, ...relevant].filter((path) => !!path))];
        await Promise.all(
          requested.map(async (path) => {
            const data = await jsonRequest<{ content: string }>(
              `/projects/${current.projectId}/file?path=${encodeURIComponent(path)}`,
              { signal: controller.signal },
            );
            if (path !== current.file && data.content.length > 50_000)
              throw new Error(`Exclude ${path}; it exceeds the relevant-file size limit.`);
            originals.set(path, data.content);
          }),
        );
      }
      const files = relevant
        .filter((path) => path !== current?.file)
        .map((path) => ({ path, content: originals.get(path) || '' }));
      if (
        (includeSource ? current?.source.length || 0 : 0) +
          files.reduce((sum, file) => sum + file.content.length, 0) +
          (includeSelection ? current?.selectedSource?.length || 0 : 0) >
        180_000
      )
        throw new Error('Reduce selected context below 180,000 characters.');
      if (sequence.current !== id) return;
      setMessages([...next, { role: 'assistant', content: '' }]);
      setPrompt('');
      const response = await fetch('/api/ai/chat', {
        method: 'POST',
        signal: controller.signal,
        headers: { 'Content-Type': 'application/json', 'X-Studio-Request': '1' },
        body: JSON.stringify({
          model,
          provider_id: savedProvider?.connection_id,
          messages: next,
          intent,
          context: {
            engine: current?.engine || '',
            language: current?.language || '',
            output: current?.output || '',
            file: current?.file || '',
            source: includeSource ? current?.source || '' : '',
            selected_source: includeSelection ? current?.selectedSource || '' : '',
            files,
            error: includeLog ? (current?.log || '').slice(-20_000) : '',
          },
        }),
      });
      if (!response.ok) throw await responseError(response);
      if (!response.body) throw new Error('The provider returned an empty response.');
      const reader = response.body.getReader(),
        decoder = new TextDecoder();
      let pending = '';
      while (true) {
        const part = await reader.read();
        pending += decoder.decode(part.value, { stream: !part.done });
        const lines = pending.split('\n');
        pending = lines.pop() || '';
        for (const line of lines) {
          if (!line.trim()) continue;
          const event: { content?: string; error?: string; done?: boolean } = JSON.parse(line);
          if (event.error) throw new Error(event.error);
          if (event.content) {
            answer += event.content;
            if (answer.length > 100_000)
              throw new Error('Response exceeds the size limit. Ask for a smaller change.');
            if (sequence.current === id)
              setMessages([...next, { role: 'assistant', content: answer }]);
          }
          if (event.done) completed = true;
        }
        if (part.done) break;
      }
      if (!completed) throw new Error('Response ended before completion.');
      if (!answer.trim())
        throw new Error(
          'The provider completed without an answer. Try a different prompt or local model.',
        );
      if (!current || sequence.current !== id) return;
      const edits = proposedEdits(answer);
      if (edits) {
        const reviewed = edits.map((edit) => {
          if (existingPaths.includes(edit.path) && !originals.has(edit.path))
            throw new Error(`Include ${edit.path} as a relevant file before asking to change it.`);
          return {
            ...edit,
            original: originals.get(edit.path) ?? null,
            displayOriginal:
              edit.path === current.file ? current.source : (originals.get(edit.path) ?? null),
          };
        });
        setProposal({
          projectId: current.projectId,
          file: current.file,
          engine: current.engine,
          original: current.source,
          edits: reviewed,
          draft: false,
        });
      } else {
        const code = proposedCode(answer);
        if (code !== null && current.file)
          setProposal({
            projectId: current.projectId,
            file: current.file,
            engine: current.engine,
            original: current.source,
            edits: [
              {
                path: current.file,
                content: code,
                original: originals.get(current.file) ?? null,
                displayOriginal: current.source,
              },
            ],
            draft: true,
          });
      }
    } catch (reason) {
      const stopped = controller.signal.aborted;
      // Close the provider stream on local parsing/size failures as well as Stop.
      controller.abort();
      if (sequence.current === id) {
        if (!answer) setPrompt((value) => value || submitted);
        setMessages((currentMessages) =>
          currentMessages.filter((message) => message.content.trim()),
        );
        if (stopped) setNotice('Generation stopped. No changes were applied.');
        else setError(reason instanceof Error ? reason.message : String(reason));
      }
    } finally {
      if (sequence.current === id) {
        setBusy(false);
        request.current = null;
      }
    }
  };

  const stale =
    !!proposal &&
    (!context ||
      context.projectId !== proposal.projectId ||
      context.file !== proposal.file ||
      context.engine !== proposal.engine ||
      context.source !== proposal.original);
  const applyFiles = async () => {
    if (!proposal || stale || working) return;
    if (proposal.draft) {
      onApply(proposal.edits[0].content);
      setProposal(null);
      setNotice('Applied to editor. Save and render when ready.');
      return;
    }
    setApplying(true);
    setError('');
    try {
      await beforeApplyFiles?.(proposal.edits.map((edit) => edit.path));
      const latest = latestContext.current;
      if (
        !latest ||
        latest.projectId !== proposal.projectId ||
        latest.file !== proposal.file ||
        latest.engine !== proposal.engine ||
        latest.source !== proposal.original
      )
        throw new Error('The active file changed after this request. Generate a fresh proposal.');
      const result = await jsonRequest<{ applied: string[] }>(
        `/ai/projects/${proposal.projectId}/apply`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Studio-Request': '1' },
          body: JSON.stringify({
            approved: true,
            expected_engine: proposal.engine,
            edits: proposal.edits.map((edit) => ({
              path: edit.path,
              content: edit.content,
              expected_original: edit.original,
            })),
          }),
        },
      );
      if (latestContext.current?.projectId === proposal.projectId) {
        const changedWhileApplying =
          latestContext.current.file !== proposal.file ||
          latestContext.current.source !== proposal.original;
        const activeEdit = proposal.edits.find((edit) => edit.path === latestContext.current?.file);
        if (!changedWhileApplying) {
          if (activeEdit) onApply(activeEdit.content);
          await onAppliedFiles?.(result.applied);
        } else {
          // Preserve typing/navigation that occurred while the request was in flight.
          onApply(latestContext.current.source);
        }
        setPaths(await contextFilePaths(proposal.projectId));
        setProposal(null);
        setNotice(
          changedWhileApplying
            ? 'Approved files were saved. Your newer editor changes were kept; save or reopen when ready.'
            : `Saved ${result.applied.length} approved file${result.applied.length === 1 ? '' : 's'}. Render separately when ready.`,
        );
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setApplying(false);
    }
  };

  const quickPrompt = (value: Intent, text: string) => {
    setIntent(value);
    setPrompt(text);
    if (value === 'debug') setIncludeLog(true);
  };
  return (
    <section className="ai-panel" aria-label="AI assistant">
      <div className="panel-heading">
        <span>AI ASSISTANT</span>
        <button onClick={onClose} aria-label="Close AI panel">
          ×
        </button>
      </div>
      <div className="ai-mode" role="group" aria-label="AI connection mode">
        <button
          aria-pressed={mode === 'local'}
          disabled={working || providerLoading}
          onClick={() => switchMode('local')}
        >
          Local
        </button>
        <button
          aria-pressed={mode === 'external'}
          disabled={working || providerLoading}
          onClick={() => switchMode('external')}
        >
          External
        </button>
        <span>{unsavedConnection ? 'Unsaved connection' : 'Saved connection'}</span>
      </div>
      <div className="ai-model">
        <label htmlFor="ai-model">Model</label>
        {mode === 'local' ? (
          <select
            id="ai-model"
            value={model}
            onChange={(event) => setModel(event.target.value)}
            disabled={!models.length || working || providerLoading}
          >
            {models.length ? (
              models.map((item) => <option key={item}>{item}</option>)
            ) : (
              <option value="">No model available</option>
            )}
          </select>
        ) : (
          <>
            <input
              id="ai-model"
              aria-label="Model"
              list="ai-model-suggestions"
              value={config.model}
              placeholder="Enter the provider’s model ID"
              maxLength={200}
              disabled={working || providerLoading}
              onChange={(event) => {
                setConfig({ ...config, model: event.target.value });
                setModel(event.target.value);
              }}
            />
            <datalist id="ai-model-suggestions">
              {models.map((item) => (
                <option key={item} value={item} />
              ))}
            </datalist>
          </>
        )}
        {mode === 'local' && (
          <button
            disabled={working || providerLoading || unsavedConnection}
            onClick={() => savedProvider && void refreshModels(savedProvider)}
          >
            Refresh
          </button>
        )}
      </div>
      <details
        className="ai-provider"
        open={providerOpen}
        onToggle={(event) => setProviderOpen(event.currentTarget.open)}
      >
        <summary>Connection settings</summary>
        {mode === 'external' && (
          <label>
            Provider preset
            <select
              aria-label="External provider preset"
              value={selectedPreset(config)}
              disabled={working || providerLoading}
              onChange={(event) => {
                const preset = providerPresets[event.target.value as keyof typeof providerPresets];
                setConfig({
                  ...config,
                  kind: preset?.kind || 'openai-compatible',
                  base_url: preset?.base_url || '',
                  model: '',
                });
                setModel('');
              }}
            >
              {Object.entries(providerPresets).map(([id, preset]) => (
                <option key={id} value={id}>
                  {preset.name}
                </option>
              ))}
              <option value="custom">Custom endpoint</option>
            </select>
          </label>
        )}
        <label>
          Protocol
          <select
            aria-label="AI provider API"
            value={config.kind}
            disabled={working || providerLoading}
            onChange={(event) => {
              const kind = event.target.value as ProviderConfig['kind'];
              setConfig({
                ...config,
                kind,
                ...(mode === 'local'
                  ? {
                      base_url:
                        kind === 'ollama' ? 'http://127.0.0.1:11434' : 'http://127.0.0.1:1234/v1',
                    }
                  : {}),
              });
            }}
          >
            {mode === 'local' && <option value="ollama">Ollama</option>}
            <option value="openai-compatible">OpenAI Chat Completions</option>
            {mode === 'external' && <option value="openai-responses">OpenAI Responses</option>}
            {mode === 'external' && <option value="anthropic">Anthropic Messages</option>}
          </select>
        </label>
        <label>
          {mode === 'local' ? 'Local endpoint' : 'HTTPS API base URL'}
          <input
            aria-label="AI endpoint"
            value={config.base_url}
            disabled={working || providerLoading}
            onChange={(event) => setConfig({ ...config, base_url: event.target.value })}
          />
        </label>
        {mode === 'external' && (
          <>
            <label>
              API key
              <input
                type="password"
                aria-label="AI API key"
                autoComplete="off"
                spellCheck={false}
                value={apiKey}
                disabled={working || providerLoading}
                onChange={(event) => setApiKey(event.target.value)}
                placeholder={
                  keyConnected ? 'Leave blank to keep the stored key' : 'Enter provider API key'
                }
              />
            </label>
            {keyConnected && (
              <p className="ai-key-status" role="status">
                Key saved ·{' '}
                {savedProfile?.key_storage === 'encrypted'
                  ? 'encrypted on this computer'
                  : 'this server session'}
              </p>
            )}
            {apiKey && <p className="ai-key-status">New key · save to use this connection</p>}
            {savedProvider?.remember_available && apiKey ? (
              <label className="ai-remember">
                <input
                  type="checkbox"
                  checked={rememberKey}
                  disabled={working || providerLoading}
                  onChange={(event) => setRememberKey(event.target.checked)}
                />{' '}
                Remember key on this computer (encrypted)
              </label>
            ) : !savedProvider?.remember_available ? (
              <p className="ai-key-status">
                Keys stay in the server session. Encrypted storage is unavailable on this system.
              </p>
            ) : null}
          </>
        )}
        <details className="ai-generation">
          <summary>Generation settings</summary>
          <label>
            Maximum output tokens
            <input
              aria-label="Maximum output tokens"
              type="number"
              min={256}
              max={32768}
              step={256}
              value={config.max_tokens}
              disabled={working || providerLoading}
              onChange={(event) => setConfig({ ...config, max_tokens: Number(event.target.value) })}
            />
          </label>
          {mode === 'local' && (
            <label>
              Temperature
              <input
                aria-label="AI temperature"
                type="number"
                min={0}
                max={2}
                step={0.1}
                value={config.temperature}
                disabled={working || providerLoading}
                onChange={(event) =>
                  setConfig({ ...config, temperature: Number(event.target.value) })
                }
              />
            </label>
          )}
        </details>
        <div className="ai-actions">
          <button disabled={working || providerLoading} onClick={() => void saveProvider()}>
            {providerSaving ? 'Saving connection…' : 'Save connection'}
          </button>
          <button disabled={working || providerLoading} onClick={() => void loadProvider()}>
            Reload connection
          </button>
          {keyConnected && (
            <button
              disabled={working || providerLoading || unsavedConnection}
              onClick={() => void saveProvider(true)}
            >
              Forget key
            </button>
          )}
        </div>
      </details>
      {unsavedConnection && !providerLoading && (
        <p className="ai-note ai-connection-notice">
          Save connection changes before sending.{' '}
          {savedProvider && `The active connection is still ${savedProvider.mode}.`}
        </p>
      )}
      {mode === 'external' && (
        <p className="ai-external-notice" role="note">
          External destination:{' '}
          <strong title={config.base_url}>
            {providerDestination(config.base_url) || 'set an HTTPS endpoint'}
          </strong>
          . When you Send, prompts and selected code leave this computer. Provider charges may
          apply.
        </p>
      )}
      {mode === 'external' && (
        <p className="ai-note">
          Enter your provider’s text model ID. Saving stores settings; it does not verify
          credentials or contact the provider.
        </p>
      )}
      {!unsavedConnection && mode === 'local' && available === false && (
        <p className="ai-note">
          Local AI is unavailable. Start the configured provider, then refresh. The studio works
          without AI.
        </p>
      )}
      {!unsavedConnection && mode === 'local' && available && !models.length && (
        <p className="ai-note">The provider is running, but no local chat models are available.</p>
      )}
      {!unsavedConnection && mode === 'external' && !keyConnected && (
        <p className="ai-note">Add and save an API key for this external connection.</p>
      )}
      <div className="ai-messages" aria-live="polite">
        {messages.length ? (
          messages.map((message, index) => (
            <div className="ai-message" key={index}>
              <strong>{message.role === 'user' ? 'YOU' : 'ASSISTANT'}</strong>
              <pre>{message.content || (busy ? 'Thinking…' : '')}</pre>
            </div>
          ))
        ) : (
          <p className="ai-note">
            Generate code, explain a selection or review fixes. Choose exactly which files to
            include.
          </p>
        )}
      </div>
      {(error || (!unsavedConnection && modelError)) && (
        <p className="ai-error" role="alert">
          {error || modelError}
        </p>
      )}
      {notice && (
        <p className="ai-note" role="status">
          {notice}
        </p>
      )}
      {proposal && (
        <div className="ai-review">
          <strong>
            REVIEW{' '}
            {proposal.edits.length === 1
              ? 'PROPOSED FILE'
              : `${proposal.edits.length} PROPOSED FILES`}
          </strong>
          <p>
            {proposal.draft
              ? 'Applying changes the editor draft. Save and render separately.'
              : 'Apply writes these files to the project after checking their original versions. It never starts execution.'}
          </p>
          {proposal.edits.map((edit) => (
            <details key={edit.path} open={proposal.edits.length === 1}>
              <summary>
                {edit.path}
                {edit.original === null ? ' · new file' : ''}
              </summary>
              <div className="ai-versions">
                <div>
                  <span>Original at request</span>
                  <pre>{edit.displayOriginal ?? '(new file)'}</pre>
                </div>
                <div>
                  <span>Proposed</span>
                  <pre>{edit.content}</pre>
                </div>
              </div>
            </details>
          ))}
          {stale && (
            <p className="ai-error">
              The active file changed after this request. Generate a fresh proposal.
            </p>
          )}
          <div className="ai-actions">
            <button disabled={stale || working} onClick={() => void applyFiles()}>
              {applying ? 'Applying…' : proposal.draft ? 'Apply to editor' : 'Apply approved files'}
            </button>
            <button disabled={working} onClick={() => setProposal(null)}>
              Dismiss
            </button>
          </div>
        </div>
      )}
      <div className="ai-compose">
        <div className="ai-quick">
          <button
            disabled={!context?.file || working}
            onClick={() =>
              quickPrompt(
                'generate',
                'Improve the active file for this engine. Return a complete, working source file.',
              )
            }
          >
            Generate
          </button>
          <button
            disabled={!context?.file || working}
            onClick={() =>
              quickPrompt(
                'explain',
                'Explain the selected source, or the active file if no selection is provided.',
              )
            }
          >
            Explain
          </button>
          <button
            disabled={!context?.log || working}
            onClick={() =>
              quickPrompt(
                'debug',
                'Explain the render error and propose the smallest correction to the supplied files.',
              )
            }
          >
            Debug error
          </button>
          <button
            disabled={!context || working}
            onClick={() =>
              quickPrompt(
                'starter',
                'Create a complete starter project for this engine in the current project. Return a structured JSON edits proposal and preserve unrelated files.',
              )
            }
          >
            Starter project
          </button>
        </div>
        <div className="ai-options">
          <label>
            <input
              type="checkbox"
              checked={includeSource}
              disabled={!context?.file || working}
              onChange={(event) => setIncludeSource(event.target.checked)}
            />{' '}
            Active file
          </label>
          <label>
            <input
              type="checkbox"
              checked={includeSelection}
              disabled={!context?.selectedSource || working}
              onChange={(event) => setIncludeSelection(event.target.checked)}
            />{' '}
            Selection
          </label>
          <label>
            <input
              type="checkbox"
              checked={includeLog}
              disabled={!context?.log || working}
              onChange={(event) => setIncludeLog(event.target.checked)}
            />{' '}
            Render log
          </label>
        </div>
        {context && (
          <details className="ai-files">
            <summary>Relevant files · {relevant.length}/6</summary>
            {paths
              .filter((path) => path !== context.file)
              .map((path) => (
                <label key={path}>
                  <input
                    type="checkbox"
                    checked={relevant.includes(path)}
                    disabled={working || (!relevant.includes(path) && relevant.length >= 6)}
                    onChange={(event) =>
                      setRelevant((current) =>
                        event.target.checked
                          ? [...current, path]
                          : current.filter((item) => item !== path),
                      )
                    }
                  />
                  {path}
                </label>
              ))}
            {!paths.some((path) => path !== context.file) && <p>No additional files.</p>}
          </details>
        )}
        <textarea
          value={prompt}
          onChange={(event) => setPrompt(event.target.value)}
          placeholder="Ask the assistant…"
          maxLength={100000}
          aria-label="AI prompt"
        />
        <div className="ai-actions">
          <button
            disabled={
              working ||
              providerLoading ||
              unsavedConnection ||
              !model.trim() ||
              !prompt.trim() ||
              (mode === 'external' && !keyConnected)
            }
            onClick={() => void send()}
          >
            Send
          </button>
          {busy && <button onClick={() => request.current?.abort()}>Stop</button>}
          <button
            disabled={working || !messages.length}
            onClick={() => {
              setMessages([]);
              setProposal(null);
              setError('');
              setNotice('');
            }}
          >
            Clear
          </button>
        </div>
      </div>
    </section>
  );
}
