export interface ValidationError {
  /** JSON Pointer to the offending value ("" is the document root). */
  path: string;
  message: string;
}
export interface ValidationResult {
  valid: boolean;
  errors: ValidationError[];
}
/** Version of the schema this package ships. */
export declare const SCHEMA_VERSION: string;
/** The schema's $id. */
export declare const SCHEMA_ID: string;
/** timeline.schema.json as a plain object. */
export declare const schema: Record<string, unknown>;
/** Validate a parsed timeline document against the schema plus semantic checks. */
export declare const validate: (doc: unknown) => ValidationResult;
/** Whether this package can read documents written at `version`. */
export declare const satisfies: (version: string) => boolean;
/** Throws if the document's schemaVersion isn't one this package reads. */
export declare const checkVersion: (doc: { schemaVersion?: unknown }) => void;
/** Throws an Error listing every problem if the document is invalid. */
export declare const assertValid: (doc: unknown) => void;
