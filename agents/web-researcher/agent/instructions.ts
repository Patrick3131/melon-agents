import { defineDynamic } from "eve/instructions";
import { operator } from "./lib/access";
import task from "./lib/task";

export default defineDynamic(({ session }) => operator(session) ? task : null);
