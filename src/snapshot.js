import { readFileSync } from "node:fs";

export default readFileSync(new URL("../catalog.json.gz", import.meta.url));
