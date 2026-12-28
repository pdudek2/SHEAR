import Module from 'node:module'

type Load = (name: string, ...rest: unknown[]) => unknown

// From here on `require` gives `stub` for every module so named, also inside the modules it loads. It is for one test
// file, which runs in its own process. `registerHooks` would do the same, but the oldest Node we support lacks it.
export function stubModules(names: RegExp, stub: object) {
  const loader = Module as unknown as { _load: Load }
  const load = loader._load
  loader._load = (name, ...rest) => names.test(name) ? stub : load(name, ...rest)
}
