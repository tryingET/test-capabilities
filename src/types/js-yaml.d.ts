declare module "js-yaml" {
  export interface LoadOptions {
    maxTotalMergeKeys?: number;
  }

  const yaml: {
    load(content: string, opts?: LoadOptions): unknown;
  };

  export default yaml;
}
