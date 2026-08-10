import type {
  BackendStatus,
  ListInput,
  MemoryMatch,
  MemoryRecord,
  RecallInput,
  RememberInput,
  RememberResult,
} from "./types.js";

export interface MemoryBackend {
  readonly name: string;
  initialize(): Promise<void>;
  remember(input: RememberInput): Promise<RememberResult>;
  recall(input: RecallInput): Promise<MemoryMatch[]>;
  get(id: string): Promise<MemoryRecord | null>;
  list(input: ListInput): Promise<MemoryRecord[]>;
  forget(id: string): Promise<boolean>;
  status(): Promise<BackendStatus>;
  close(): Promise<void>;
}

export class MemoryBackendError extends Error {
  constructor(
    message: string,
    readonly code:
      | "INVALID_INPUT"
      | "NOT_FOUND"
      | "NOT_CONFIGURED"
      | "NOT_SUPPORTED"
      | "BACKEND_UNAVAILABLE"
      | "BACKEND_ERROR",
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "MemoryBackendError";
  }
}
