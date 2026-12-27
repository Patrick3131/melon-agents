import type { NextApiRequest, NextApiResponse } from "next";
import { operatorRead } from "../../../operator-read";

export default function catalog(req: NextApiRequest, res: NextApiResponse) {
  return operatorRead(req, res, "catalog");
}
