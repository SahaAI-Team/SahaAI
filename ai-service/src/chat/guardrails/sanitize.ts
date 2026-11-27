import { HttpError } from "../../errors.js";

export const MAX_INPUT_CHARS = 2000;

// Control chars (keep \n \t) plus zero-width / bidi-override characters used to smuggle text.
const INVISIBLE =
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F​-‏‪-‮⁠-⁤﻿]/g;

/** Normalises and bounds user input. Throws 400 on non-string/empty input. */
export const sanitizeInput = (raw: unknown): string => {
  if (typeof raw !== "string") throw new HttpError(400, "Message must be text", "invalid_input");
  const cleaned = raw
    .normalize("NFKC")
    .replace(INVISIBLE, "")
    .replace(/<<<|>>>/g, "") // reserved for our data delimiters
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, MAX_INPUT_CHARS);
  if (!cleaned) throw new HttpError(400, "Message is empty", "invalid_input");
  return cleaned;
};
