/// <reference types="vite/client" />
declare module "*.vue" {
  import type { DefineComponent } from "vue";
  const component: DefineComponent<object, object, unknown>;
  export default component;
}
declare const __APP_VERSION__: string;
declare module "*.md?raw" {
  const content: string;
  export default content;
}
interface ImportMetaEnv {
  readonly VITE_SITE_URL?: string;
}
