// Short order codes (N-48273): digits only, the last one a Damm check digit, so one wrong digit or two
// swapped neighbours never give another valid code. Pure, apart from the default random source.
import { randomInt as cryptoRandomInt } from "node:crypto";

// Damm's order-10 quasigroup (H. M. Damm, 2004).
const DAMM = [
  [0, 3, 1, 7, 5, 9, 8, 6, 4, 2],
  [7, 0, 9, 2, 1, 5, 4, 8, 6, 3],
  [4, 2, 0, 6, 8, 7, 1, 3, 5, 9],
  [1, 7, 5, 0, 9, 8, 3, 4, 2, 6],
  [6, 1, 2, 3, 0, 4, 5, 9, 7, 8],
  [3, 6, 7, 4, 2, 0, 9, 5, 8, 1],
  [5, 8, 6, 9, 7, 2, 0, 1, 3, 4],
  [8, 9, 4, 5, 3, 6, 2, 0, 1, 7],
  [9, 4, 3, 8, 6, 1, 7, 2, 0, 5],
  [2, 5, 8, 1, 4, 3, 6, 7, 9, 0],
];

const interim = digits => [...digits].reduce((row, d) => DAMM[row][Number(d)], 0);

export const dammDigit = digits => String(interim(digits));

export const makeCode = body => "N-" + body + dammDigit(body);

export const isValidCode = code => typeof code === "string" && /^N-\d{5,8}$/.test(code) && interim(code.slice(2)) === 0;

// `length` random digits; randomInt(n) returns 0…n-1.
export const randomBody = (length, randomInt = cryptoRandomInt) => {
  let s = "";
  for (let i = 0; i < length; i++) s += String(randomInt(10));
  return s;
};
