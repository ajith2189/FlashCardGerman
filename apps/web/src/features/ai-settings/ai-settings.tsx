import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { AiProviderConfig, AiTestResult, AiUsage } from '@gvs/shared';
import { Alert, Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { TextField } from '@/components/ui/field';
import { ApiError, api } from '@/lib/api';

const LABELS: Record<string, string> = {
  gemini: 'Google Gemini',
  anthropic: 'Anthropic Claude',
  openai: 'OpenAI',
  ollama: 'Ollama (local)',
};
const key = ['ai', 'providers'] as const;

function ProviderCard({ p }: { p: AiProviderConfig }) {
  const qc = useQueryClient();
  const [apiKey, setApiKey] = useState('');
  const [model, setModel] = useState(p.model ?? '');
  const [baseUrl, setBaseUrl] = useState(p.baseUrl ?? '');
  const [limit, setLimit] = useState(p.dailyLimitPerUser?.toString() ?? '');
  const [priority, setPriority] = useState(String(p.priority));
  const [result, setResult] = useState<AiTestResult>();
  const [error, setError] = useState<string>();

  const save = useMutation({
    mutationFn: (patch: Record<string, unknown>) =>
      api<AiProviderConfig>('PUT', `/api/ai/providers/${p.provider}`, patch),
    onSuccess: () => qc.invalidateQueries({ queryKey: key }),
    onError: (e) => setError(e instanceof ApiError ? e.message : 'Could not save.'),
  });
  const test = useMutation({
    mutationFn: () => api<AiTestResult>('POST', `/api/ai/providers/${p.provider}/test`, {}),
    onSuccess: setResult,
    onError: (e) => setError(e instanceof ApiError ? e.message : 'Test failed.'),
  });

  async function submit() {
    setError(undefined);
    await save.mutateAsync({
      model: model || null,
      priority: Number(priority) || 0,
      dailyLimitPerUser: limit === '' ? null : Number(limit),
      ...(p.provider === 'ollama' ? { baseUrl: baseUrl || null } : {}),
      // the key is write-only: only sent when typed
      ...(apiKey ? { apiKey } : {}),
    });
    setApiKey('');
  }

  return (
    <Card className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold">{LABELS[p.provider] ?? p.provider}</h2>
        <label className="flex min-h-11 items-center gap-2">
          <input
            type="checkbox"
            className="size-5"
            checked={p.enabled}
            onChange={(e) => save.mutate({ enabled: e.target.checked })}
          />
          Enabled
        </label>
      </div>
      {p.notice && <Alert tone="warning">{p.notice}</Alert>}
      <div className="grid gap-4 sm:grid-cols-2">
        {p.provider !== 'ollama' && (
          <TextField
            label="API key"
            type="password"
            autoComplete="off"
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
            placeholder={p.hasKey ? 'Stored. Type a new key to replace it.' : 'Paste a key'}
            hint="Stored encrypted. It is never shown again."
          />
        )}
        {p.provider === 'ollama' && (
          <TextField
            label="Base URL"
            value={baseUrl}
            onChange={(e) => setBaseUrl(e.target.value)}
            placeholder="http://localhost:11434"
          />
        )}
        <TextField label="Model" value={model} onChange={(e) => setModel(e.target.value)} />
        <TextField
          label="Priority (lower is tried first)"
          type="number"
          min={0}
          value={priority}
          onChange={(e) => setPriority(e.target.value)}
        />
        <TextField
          label="Daily limit per user"
          type="number"
          min={0}
          value={limit}
          onChange={(e) => setLimit(e.target.value)}
          hint="Empty means no limit."
        />
      </div>
      {error && <Alert tone="danger">{error}</Alert>}
      {result && <Alert tone={result.ok ? 'success' : 'danger'}>{result.message}</Alert>}
      <div className="flex gap-3">
        <Button onClick={submit} loading={save.isPending}>
          Save
        </Button>
        <Button variant="secondary" onClick={() => test.mutate()} loading={test.isPending}>
          Test connection
        </Button>
      </div>
    </Card>
  );
}

export function AiSettings() {
  const providers = useQuery({
    queryKey: key,
    queryFn: () => api<AiProviderConfig[]>('GET', '/api/ai/providers'),
  });
  const usage = useQuery({
    queryKey: ['ai', 'usage'],
    queryFn: () => api<AiUsage>('GET', '/api/ai/usage'),
  });
  return (
    <div className="space-y-4">
      <p className="text-muted">
        AI only fills gaps the dictionary cannot (translation, usage notes, category). Dictionary
        facts always win, and anything AI-only is marked for you to confirm. Used today:{' '}
        {usage.data?.today ?? 0}
        {usage.data?.limit ? ` of ${usage.data.limit}` : ''}.
      </p>
      {providers.isError && <Alert tone="danger">Could not load providers.</Alert>}
      {providers.data?.map((p) => (
        <ProviderCard key={p.provider} p={p} />
      ))}
    </div>
  );
}
