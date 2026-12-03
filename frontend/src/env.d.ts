/// <reference types="vite/client" />
declare const __CLACAMIEU_DEV__: {
  url: string;
  token: string;
  services: boolean;
} | null;
declare module "*.webp" {
  const url: string;
  export default url;
}
