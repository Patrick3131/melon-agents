// Use the same natural order on the server and in the browser.
export const alphabetical = new Intl.Collator("en", { numeric: true, sensitivity: "base" }).compare;
