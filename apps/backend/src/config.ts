export const storage = {
  postgres: process.env.MELON_WORLD === "postgres",
  directory: process.env.WORKFLOW_LOCAL_DATA_DIR || ".eve/.workflow-data",
  url: process.env.WORKFLOW_POSTGRES_URL,
};
