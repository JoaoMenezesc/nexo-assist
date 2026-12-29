'use client';

import { Check, ChevronDown, ShieldAlert, TriangleAlert, X } from 'lucide-react';
import { useState } from 'react';
import { INTENT_LABEL } from '@nexo/agent/src/trace.ts';
import type { Decision, GuardNote, Step, Trace } from '@/lib/types.ts';

function StepIcon({ status }: { status: Step['status'] }) {
  if (status === 'ok') return <Check className="h-3.5 w-3.5 text-emerald-600" aria-label="feito" />;
  if (status === 'bloqueado') return <ShieldAlert className="h-3.5 w-3.5 text-amber-600" aria-label="bloqueado pelas regras" />;
  return <X className="h-3.5 w-3.5 text-red-600" aria-label="falhou" />;
}

/** As ações do agent, na ordem em que aconteceram: "✓ consultou seus chamados". */
export function StepChips({ steps, activity }: { steps: Step[]; activity?: string | null }) {
  return (
    <>
      {steps.map((step) => (
        <span key={step.id} className={`inline-flex items-center gap-1 text-xs ${step.status === 'ok' ? 'text-muted' : step.status === 'bloqueado' ? 'text-amber-700' : 'text-red-700'}`}>
          <StepIcon status={step.status} />
          {step.label}
        </span>
      ))}
      {activity && <span className="text-xs text-brand-600">{activity}…</span>}
    </>
  );
}

function confidenceTone(value: number, min: number): string {
  if (value < min) return 'bg-red-500';
  if (value < 0.75) return 'bg-amber-500';
  return 'bg-emerald-500';
}

function StepDetail({ step }: { step: Step }) {
  const [open, setOpen] = useState(false);
  const hasDetail = step.input !== '' || step.output !== '';
  return (
    <li className="py-1.5">
      <button type="button" disabled={!hasDetail} onClick={() => setOpen((v) => !v)} aria-expanded={open} className="flex w-full items-center gap-2 text-left text-xs disabled:cursor-default">
        <StepIcon status={step.status} />
        <span className="flex-1 text-ink">{step.label}</span>
        {step.retries > 0 && <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[11px] text-amber-700">{step.retries} nova{step.retries > 1 ? 's' : ''} tentativa{step.retries > 1 ? 's' : ''}</span>}
        {step.durationMs > 0 && <span className="tabular-nums text-muted">{step.durationMs} ms</span>}
        {hasDetail && <ChevronDown className={`h-3.5 w-3.5 text-muted transition ${open ? 'rotate-180' : ''}`} />}
      </button>
      {open && (
        <dl className="mt-1.5 space-y-1.5 rounded-md bg-surface p-2.5 text-[11px] leading-relaxed">
          <div><dt className="font-semibold text-muted">Ferramenta</dt><dd className="font-mono">{step.tool}</dd></div>
          {step.input && <div><dt className="font-semibold text-muted">Recebeu</dt><dd className="break-words font-mono">{step.input}</dd></div>}
          {step.output && <div><dt className="font-semibold text-muted">Devolveu</dt><dd className="break-words font-mono">{step.output}</dd></div>}
        </dl>
      )}
    </li>
  );
}

/** Detalhe de uma resposta: o que o agent entendeu, o que fez, com que segurança e por quê. */
export function DecisionPanel({ trace, minConfidence = 0.5 }: { trace: Trace; minConfidence?: number }) {
  const decision: Decision | null = trace.decision;
  const percent = decision ? Math.round(decision.confidence * 100) : null;
  return (
    <div className="mt-2 rounded-lg border border-line bg-white p-3.5 text-xs">
      {decision ? (
        <dl className="space-y-2.5">
          <div>
            <dt className="font-semibold text-muted">O que entendi</dt>
            <dd className="mt-0.5 text-ink">{decision.understanding}</dd>
          </div>
          <div className="grid gap-2.5 sm:grid-cols-2">
            <div>
              <dt className="font-semibold text-muted">Caminho escolhido</dt>
              <dd className="mt-0.5 text-ink">{INTENT_LABEL[decision.intent]}</dd>
            </div>
            <div>
              <dt className="font-semibold text-muted">Segurança</dt>
              <dd className="mt-1 flex items-center gap-2">
                <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-line" role="progressbar" aria-valuenow={percent ?? 0} aria-valuemin={0} aria-valuemax={100}>
                  <span className={`block h-full ${confidenceTone(decision.confidence, minConfidence)}`} style={{ width: `${percent}%` }} />
                </span>
                <span className="tabular-nums text-ink">{percent}%</span>
              </dd>
            </div>
          </div>
          <div>
            <dt className="font-semibold text-muted">Por quê</dt>
            <dd className="mt-0.5 text-ink">{decision.reason}</dd>
          </div>
        </dl>
      ) : (
        <p className="text-muted">O agent respondeu sem registrar a decisão.</p>
      )}

      {trace.steps.length > 0 && (
        <div className="mt-3 border-t border-line pt-2.5">
          <p className="font-semibold text-muted">O que fiz</p>
          <ol className="mt-1 divide-y divide-line">{trace.steps.map((step) => <StepDetail key={step.id} step={step} />)}</ol>
        </div>
      )}

      {trace.guards.length > 0 && (
        <div className="mt-3 space-y-1.5 border-t border-line pt-2.5">
          <p className="font-semibold text-muted">Conferência automática</p>
          {trace.guards.map((guard: GuardNote, index) => (
            <p key={index} className="flex gap-1.5 rounded-md bg-amber-50 p-2 text-amber-800">
              <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              {guard.message}
            </p>
          ))}
        </div>
      )}

      <p className="mt-3 border-t border-line pt-2.5 text-[11px] text-muted">
        {trace.model}
        {trace.usage && ` · ${trace.usage.inputTokens} tokens de entrada, ${trace.usage.outputTokens} de saída`}
        {` · ${(trace.durationMs / 1000).toFixed(1)} s`}
      </p>
    </div>
  );
}
