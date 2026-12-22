# Fonts of the order PDFs

`NovoReceiptSans-Regular.ttf` and `-Bold.ttf` are modified copies of Pretendard 1.3.9
(https://github.com/orioncactus/pretendard), under the SIL Open Font License 1.1 (`OFL.txt`).
They are renamed because "Pretendard" is a Reserved Font Name.

Changes: cut down with fontTools `subset` to Latin, punctuation, Hangul jamo and all 11,172 syllables
(U+0020-007E, 00A0-00FF, 2010-2027, 2030-205E, 20A9, 20AC, 2122, 2190-2193, 2212, 25A0-25CF, 3000-303F,
3131-318E, AC00-D7A3, FF01-FF5E); hinting removed; layout features kept: kern, tnum.
Anything else (emoji, Hanja) is dropped or shown as "?" (`drawable()` in `../orderPdf.js`).
