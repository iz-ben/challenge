import { InputError } from "./errors";

export type ControlFailure = {
  error: string;
  status: 400 | 403 | 429 | 503;
  retryAfterSeconds?: number;
};
export type ControlResult<T> = { value: T } | ControlFailure;

export class DemoControlError extends InputError {
  constructor(readonly failure: ControlFailure) {
    super(failure.error);
  }
}
