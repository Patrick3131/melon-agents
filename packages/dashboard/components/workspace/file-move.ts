import { type DragEvent, useRef, useState } from "react";

export function moveTarget(path:string, directory:string) {
  const name = path.split("/").at(-1);
  if (!name || !/\.(md|txt|csv|json)$/i.test(name)) return;
  const target = directory ? directory + "/" + name : name;
  return target === path ? undefined : target;
}

// Only accept drags started by this explorer. Never trust a path from the OS or another tab.
export function useFileMove() {
  const source = useRef<{scope:string;path:string} | null>(null);
  const [pending, set] = useState<{scope:string;path:string;target:string}>();
  function start(scope:string, path:string) {
    return {
      draggable:true,
      onDragStart(event:DragEvent) {
        source.current = {scope,path};
        event.dataTransfer.clearData();
        event.dataTransfer.setData("application/x-melon-file","move");
        event.dataTransfer.effectAllowed = "move";
      },
      onDragEnd() { source.current = null; },
    };
  }
  function destination(scope:string, directory = "") {
    function target(event:DragEvent) {
      const file = source.current;
      if (file?.scope !== scope || !event.dataTransfer.types.includes("application/x-melon-file")) return;
      return moveTarget(file.path,directory);
    }
    return {
      onDragOver(event:DragEvent) {
        if (!target(event)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
        event.currentTarget.setAttribute("data-drop","true");
      },
      onDragLeave(event:DragEvent) { event.currentTarget.removeAttribute("data-drop"); },
      onDrop(event:DragEvent) {
        event.currentTarget.removeAttribute("data-drop");
        const path = target(event);
        if (!path || !source.current) return;
        event.preventDefault();
        set({...source.current,target:path});
        source.current = null;
      },
    };
  }
  return {start,destination,pending,close:()=>set(undefined)};
}
