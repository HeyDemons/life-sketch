declare module "*.mjs" {
  export function resolveStyle(
    root: string,
    selector?: string,
  ): {
    prompt: string;
    references: { absolute_path: string }[];
    example_path?: string | null;
  };
  export function loadStyleLibrary(root: string): {
    catalog: { styles: unknown[]; featured_styles: string[] };
  };
}
