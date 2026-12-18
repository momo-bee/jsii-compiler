import * as crypto from 'node:crypto';
import * as zlib from 'node:zlib';
import * as spec from '@jsii/spec';

/** Mirror of strada `_fingerprint`: sort keys, hash, stamp `fingerprint`. */
export function fingerprint(assembly: spec.Assembly): spec.Assembly {
  delete (assembly as any).fingerprint;
  const sorted = sortJson(assembly);
  const hash = crypto.createHash('sha256').update(JSON.stringify(sorted)).digest('base64');
  return { ...sorted, fingerprint: hash };
}

/** A file of an assembly, and its content. */
export interface AssemblyFile {
  readonly name: string;
  readonly data: Uint8Array;
}

/**
 * The files `writeAssembly` of `@jsii/spec` writes for an assembly, in the order it writes them: `.jsii`, or the
 * `.jsii` that points to the compressed file and then `.jsii.gz`. Each `data` has an `ArrayBuffer` of its own, so it can
 * be transferred to another thread.
 */
export function assemblyFiles(assembly: spec.Assembly, compress: boolean): AssemblyFile[] {
  const text = (value: string) => new TextEncoder().encode(value);
  if (!compress) {
    return [{ name: spec.SPEC_FILE_NAME, data: text(JSON.stringify(assembly, null, 2)) }];
  }
  return compressedFiles(JSON.stringify(assembly));
}

/**
 * The compressed files of `fingerprint(assembly)` in watch mode, where each build changes only a few types. The text
 * of each type is made once and kept, and the files are not made again for an assembly that did not change.
 *
 * @internal for watch mode.
 */
export class AssemblyFiles {
  /** The text of each type as `fingerprint` sorts it. A type is frozen once its text is kept, so it cannot change. */
  private readonly typeTexts = new WeakMap<spec.Type, string>();
  private lastHash?: string;

  /** The files, or `undefined` when they are the same as those of the last call. */
  public compressed(assembly: spec.Assembly): AssemblyFile[] | undefined {
    delete (assembly as any).fingerprint;
    const sortedText = this.sortedText(assembly);
    const hash = crypto.createHash('sha256').update(sortedText).digest('base64');
    if (hash === this.lastHash) {
      return undefined;
    }
    this.lastHash = hash;
    // The fingerprint is the last key of `fingerprint(assembly)`, so its text is added at the end.
    return compressedFiles(`${sortedText.slice(0, -1)},"fingerprint":${JSON.stringify(hash)}}`);
  }

  /** `JSON.stringify(sortJson(assembly))`, from the kept texts of the types. */
  private sortedText(assembly: spec.Assembly): string {
    const entries = Object.keys(assembly)
      .sort()
      .filter((key) => (assembly as any)[key] !== undefined)
      .map((key) => {
        const value =
          key === 'types' ? this.typesText(assembly.types ?? {}) : JSON.stringify(sortJson((assembly as any)[key]));
        return `${JSON.stringify(key)}:${value}`;
      });
    return `{${entries.join(',')}}`;
  }

  private typesText(types: Readonly<Record<string, spec.Type>>): string {
    const entries = Object.keys(types)
      .sort()
      .map((fqn) => `${JSON.stringify(fqn)}:${this.typeText(types[fqn])}`);
    return `{${entries.join(',')}}`;
  }

  private typeText(type: spec.Type): string {
    let text = this.typeTexts.get(type);
    if (text == null) {
      text = JSON.stringify(sortJson(type));
      this.typeTexts.set(deepFreeze(type), text);
    }
    return text;
  }
}

/** Freeze an object and everything in it. */
function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) {
      deepFreeze(child);
    }
  }
  return value;
}

/** The `.jsii` file that points to the compressed file, and the compressed file of the assembly's text. */
function compressedFiles(assemblyText: string): AssemblyFile[] {
  const text = (value: string) => new TextEncoder().encode(value);
  const gzipped = zlib.gzipSync(assemblyText);
  return [
    {
      name: spec.SPEC_FILE_NAME,
      data: text(
        JSON.stringify({
          schema: 'jsii/file-redirect',
          compression: 'gzip',
          filename: spec.SPEC_FILE_NAME_COMPRESSED,
        }),
      ),
    },
    { name: spec.SPEC_FILE_NAME_COMPRESSED, data: new Uint8Array(gzipped) },
  ];
}

/**
 * A copy of `value` with the keys of every object sorted, like `sort-json`. That one copies its options for every node
 * and sorts the indices of every array as text, filling the copy out of order (it took 4s of the 5s of the fingerprint
 * of aws-cdk-lib's assembly). The arrays here keep their order, which is all its result is for them.
 */
function sortJson(value: any): any {
  if (typeof value !== 'object' || value === null) {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map(sortJson);
  }
  const copy: any = {};
  for (const key of Object.keys(value).sort()) {
    copy[key] = sortJson(value[key]);
  }
  return copy;
}
