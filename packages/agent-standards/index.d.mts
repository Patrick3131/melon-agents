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
  checkOwner(owner: string): void;
  checkLayout(folder: string): void;
  checkMounts(): Map<string, string>;
  checkImport(folder: string, file: string, specifier: string): void;
  checkToolOwner(path: string, source: string): void;
};
