export const summaryFile = process.env.GITHUB_STEP_SUMMARY;
export const outputFile = process.env.GITHUB_OUTPUT;
export const testEnvironment = () => ({ ...process.env, NODE_TEST_CONTEXT: undefined });
