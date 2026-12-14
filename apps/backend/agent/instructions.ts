import { defineDynamic } from "eve/instructions";

// Eve requires a root slot. Each mounted extension supplies its own instructions.
export default defineDynamic(() => null);
