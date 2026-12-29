/**
 * A tracking number written as "3401 7725 90" is several numbers to the bidi
 * algorithm, which reverses their order in Arabic. Whatever draws an answer
 * isolates each such run, left to right; the stored text is never changed.
 *
 * Split with a capture, so the runs are the odd entries.
 */
export const DIGIT_GROUPS = /(\p{Nd}+(?:[ \u00a0]\p{Nd}+)+)/u;
