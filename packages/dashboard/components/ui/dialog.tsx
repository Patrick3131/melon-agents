"use client";
import * as Primitive from "@radix-ui/react-dialog";
import { X } from "lucide-react";
export const Dialog = Primitive.Root;
export const DialogTrigger = Primitive.Trigger;
export const DialogTitle = Primitive.Title;
export const DialogDescription = Primitive.Description;
export function DialogContent({ children }: { children: React.ReactNode }) {
  return (
    <Primitive.Portal>
      <Primitive.Overlay className="overlay" />
      <Primitive.Content className="dialog">
        {children}
        <Primitive.Close className="icon close" aria-label="Close dialog">
          <X size={16} />
        </Primitive.Close>
      </Primitive.Content>
    </Primitive.Portal>
  );
}
