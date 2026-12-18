/** Fixed local support-report schema. Never accept filenames, raw errors,
 * source values, identifiers, arbitrary context objects or wall-clock times. */
import { version } from '../package.json';

const operations = ['import', 'reviewedMapping', 'groupedExport', 'savedCopy'] as const;
export type DiagnosticOperation = typeof operations[number];
const completedStatuses = ['completed', 'unsupported-input', 'input-limit', 'processing-failed', 'worker-error',
  'storage-failed', 'no-saved-copy', 'cancelled'] as const;
export type DiagnosticCompletion = typeof completedStatuses[number];
type DiagnosticStatus = DiagnosticCompletion | 'not-run' | 'in-progress';
type Duration = 'under-100ms' | '100ms-to-under-1s' | '1s-to-under-10s' | '10s-or-more' | 'unavailable';
type Result = { status: DiagnosticStatus; duration: Duration | null };
type LocalOperations = Record<DiagnosticOperation, Result>;
function elapsed(start: number, end: number): Duration {
  const ms = end-start;
  if (!Number.isFinite(ms) || ms < 0) return 'unavailable';
  return ms < 100 ? 'under-100ms' : ms < 1000 ? '100ms-to-under-1s' : ms < 10000 ? '1s-to-under-10s' : '10s-or-more';
}
const blank = (): LocalOperations => ({
  import:{status:'not-run',duration:null}, reviewedMapping:{status:'not-run',duration:null},
  groupedExport:{status:'not-run',duration:null}, savedCopy:{status:'not-run',duration:null},
});
export class LocalDiagnostics {
  private results = blank();
  private pending: Partial<Record<DiagnosticOperation, number>> = {};
  constructor(private readonly now: () => number = () => performance.now()) {}
  start(operation: DiagnosticOperation) {
    if (!operations.includes(operation)) return;
    this.pending[operation] = this.now();
    this.results[operation] = {status:'in-progress',duration:null};
  }
  finish(operation: DiagnosticOperation, status: DiagnosticCompletion) {
    // Runtime whitelist guards accidental future misuse as well as TS callers.
    if (!operations.includes(operation) || !completedStatuses.includes(status)) return;
    const start = this.pending[operation];
    if (start === undefined) return;
    delete this.pending[operation];
    this.results[operation] = {status,duration:elapsed(start,this.now())};
  }
  clear() { this.pending = {}; this.results = blank(); }
  report() {
    const results = blank();
    for (const operation of operations) {
      const start = this.pending[operation];
      const current = this.results[operation];
      results[operation] = {status:current.status,duration:start===undefined ? current.duration : elapsed(start,this.now())};
    }
    return {
      schema:1, app:'EdgeView local worksheet', appVersion:version,
      capabilityChecks:'Present/absent refers to API availability only; unknown means the check could not be evaluated. Not a readiness, storage, privacy or compatibility test.',
      capabilities:{
        fileBlobApi:present(()=>typeof File === 'function' && typeof Blob === 'function'),
        workerApi:present(()=>typeof Worker === 'function'),
        textDecoderApi:present(()=>typeof TextDecoder === 'function'),
        indexedDbApi:present(()=>typeof indexedDB !== 'undefined' && indexedDB !== null),
        secureContext:present(()=>globalThis.isSecureContext===true),
        secureCryptoDigestApi:present(()=>typeof globalThis.crypto?.subtle?.digest === 'function'),
        rawDeflateConstructor:present(()=>{
          if (typeof DecompressionStream !== 'function') return false;
          try { new DecompressionStream('deflate-raw'); return true; }
          catch(error) { if (error instanceof TypeError) return false; throw error; }
        }),
      },
      semantics:'Last initiated action per category in this tab only. Completed means local processing ended, not a saved download or verified dataset. Saved copy covers storage read/write/delete, not later import/mapping validation.',
      operations:results,
    };
  }
}
function present(check:()=>boolean): 'present' | 'absent' | 'unknown' {
  try { return check()===true ? 'present' : 'absent'; } catch { return 'unknown'; }
}
