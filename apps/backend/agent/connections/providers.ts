import { defineDynamic } from "eve/connections";
import { providerConnections } from "@melon/tool-providers";

export default defineDynamic(() => providerConnections());
