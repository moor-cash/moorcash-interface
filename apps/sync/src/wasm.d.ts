/** Wrangler compiles it ahead and hands over the module. */
declare module '*.wasm' {
  const module: WebAssembly.Module;
  export default module;
}
