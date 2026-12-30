import { ChevronRight, Folder } from "lucide-react";
import type { ReactNode } from "react";
import { alphabetical } from "../../lib/alphabetical";
import s from "./documents.module.css";

export type FolderExpansion = {
  isOpen: (path: string) => boolean;
  toggle: (path: string) => void;
};

type Branch<T> = {
  files: T[];
  folders: Map<string, Branch<T>>;
};

function branch<T>(): Branch<T> {
  return { files: [], folders: new Map() };
}

export function FileTree<T extends { path: string }>({
  files,
  searching,
  expanded,
  labels,
  renderFile,
}: {
  files: T[];
  searching: boolean;
  expanded?: FolderExpansion;
  labels?: Map<string, string>;
  renderFile: (file: T) => ReactNode;
}) {
  const root = branch<T>();
  const title = (prefix: string, label: string) => labels?.get(prefix + label + "/") ?? label;
  for (const file of files) {
    let node = root;
    for (const part of file.path.split("/").slice(0, -1)) {
      const child = node.folders.get(part) ?? branch<T>();
      node.folders.set(part, child);
      node = child;
    }
    node.files.push(file);
  }

  function render(node: Branch<T>, depth: number, prefix = ""): ReactNode {
    return (
      <div
        className={s.folder}
        style={{ paddingLeft: depth > 0 && depth <= 4 ? 12 : 0 }}
      >
        {node.files.sort((a,b) => alphabetical(a.path, b.path)).map(renderFile)}
        {[...node.folders]
          .sort(([a], [b]) => alphabetical(title(prefix, a), title(prefix, b)))
          .map(([label, child]) => {
            const path = prefix + label + "/";
            return <details key={label} open={searching || expanded?.isOpen(path)}>
              <summary title={title(prefix, label)} onClick={expanded ? event => {
                event.preventDefault();
                expanded.toggle(path);
              } : undefined}>
                <ChevronRight size={13} />
                <Folder size={15} />
                <span>{title(prefix, label)}</span>
              </summary>
              {(!expanded || searching || expanded.isOpen(path)) && render(child, depth + 1, path)}
            </details>;
          })}
      </div>
    );
  }
  return render(root, 0);
}
