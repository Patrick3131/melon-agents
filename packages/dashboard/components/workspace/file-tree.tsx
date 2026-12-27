import { ChevronRight, Folder } from "lucide-react";
import type { ReactNode } from "react";
import s from "./documents.module.css";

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
  active,
  renderFile,
}: {
  files: T[];
  searching: boolean;
  active?: string;
  renderFile: (file: T) => ReactNode;
}) {
  const root = branch<T>();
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
        {node.files.map(renderFile)}
        {[...node.folders]
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([label, child]) => (
            <details key={label} open={searching || active?.startsWith(prefix + label + "/")}>
              <summary title={label}>
                <ChevronRight size={13} />
                <Folder size={15} />
                <span>{label}</span>
              </summary>
              {render(child, depth + 1, prefix + label + "/")}
            </details>
          ))}
      </div>
    );
  }
  return render(root, 0);
}
