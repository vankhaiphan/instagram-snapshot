// Vite's `?inline` suffix turns a stylesheet import into its compiled CSS text
// (the content-script overlay injects it into its shadow root).
declare module "*.css?inline" {
  const css: string
  export default css
}
