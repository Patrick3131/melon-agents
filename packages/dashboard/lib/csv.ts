import Papa from "papaparse";

// Keep the source strings intact, including identifiers with leading zeroes.
export function parseCsv(text: string) {
  const result = Papa.parse<string[]>(text, {skipEmptyLines:true, delimitersToGuess:[",",";","\t"]});
  if (result.errors.some(error => error.code !== "UndetectableDelimiter"))
    throw Error("Some quoted fields could not be read.");
  const [headers, ...rows] = result.data;
  if (!headers?.length) throw Error("The file is empty.");
  if (headers.length > 200 || rows.length > 50000) throw Error("This file is too large for the grid.");
  if (rows.some(row => row.length !== headers.length)) throw Error("The rows have different numbers of fields.");
  return { headers, rows };
}
