import "server-only";

export const privateWorkbench = () => process.env.MELON_WORKBENCH === "private";
