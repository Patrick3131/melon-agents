import { defineDynamic } from "eve/tools";
import read_file from "eve/tools/read_file";
import { operator } from "../lib/access";

export default defineDynamic(({ session }) => operator(session) ? { read_file } : null);
