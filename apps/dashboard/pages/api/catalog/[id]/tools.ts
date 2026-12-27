import type { NextApiRequest, NextApiResponse } from "next";
import { operatorRead } from "../../../../operator-read";

export default function tools(req: NextApiRequest, res: NextApiResponse) {
  const { id } = req.query;
  if (typeof id !== "string" || !/^[\w-]+$/.test(id)) return res.status(404).end();
  return operatorRead(req, res, `catalog/${id}/tools`);
}
