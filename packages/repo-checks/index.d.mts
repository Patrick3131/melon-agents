export interface WorkspaceOptions {
  sharedTools?: string[];
  agentIds?: string[];
  packageDependencies?: Record<string, string[]>;
  exclude?: string[];
  generated?: string[];
  allowBackendTools?: boolean;
  standalone?: boolean;
}

export function workspaceChecks(root: string, options?: WorkspaceOptions): {
  checkAll(): void;
  checkImport(folder: string, file: string, specifier: string): void;
  checkToolOwner(path: string, source: string): void;
};
