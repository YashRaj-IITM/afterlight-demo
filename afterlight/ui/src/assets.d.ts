// Vite resolves imported image files to a bundled, hashed URL.
declare module '*.webp' {
  const src: string;
  export default src;
}
