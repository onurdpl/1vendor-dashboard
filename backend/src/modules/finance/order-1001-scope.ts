// Exact one-time scope. No display-number matching or configurable exclusions.
export const order1001 = 'shopify-order-internal-1001';
export const retirement = 'test-order-1001-retirement-v1';
export const pairs = [
  {"vendor":"yalispor","allocation":"alloc-yalispor-1001","sale":"fin-yalispor-sale-1001","refund":"fin-yalispor-refund-1001","refundRecord":"refund-yalispor-1001","externalRefund":"1001-rf-a","adjustment":"cmql9ifem000fbd3nuxbptswp","approval":"cmq81gf6e00019235478g8zvo","saleLine":"cmq81gf6e00039235nst326dx","payout":"cmp4ankmo00016p21ydlzuotx","payoutLine":"cmp4ankmo00036p21ukenucoc","gross":12000,"commission":1200,"vat":0,"net":10800,"reservation":"cmqrmp4l000108l3oxvairz4f","draft":"cmqrmp4ij000l8l3oe9afyci2","draftLine":"cmqrmp4ij000u8l3oaumrqfhg","saleStatus":"ACCRUING"},
  {"vendor":"sporjinal","allocation":"alloc-sporjinal-1001","sale":"fin-sporjinal-sale-1001","refund":"fin-sporjinal-refund-1001","refundRecord":"refund-sporjinal-1001","externalRefund":"1001-rf-b","adjustment":"cmql9ifeb000dbd3n3dqhh1kv","approval":"cmq86fqre001c8535mfuop5bu","saleLine":"cmq86fqrf001e8535toma9vh8","payout":"cmp4ao8r700076p21v255xnqo","payoutLine":"cmp4ao8r700096p21zyk6rueu","gross":13500,"commission":2025,"vat":365,"net":11110,"reservation":null,"draft":null,"draftLine":null,"saleStatus":"PAYABLE"},
] as const;

// Parent, line, economic ledger, signed minor units.
export const settlementMembers = [
  ["cmq81gf6e00019235478g8zvo", "cmq81gf6e00039235nst326dx", "fin-yalispor-sale-1001", 10800, "SALE", 12000, 1200, 0, null],
  ["cmq81gf6e00019235478g8zvo", "cmq81gf6e00049235mp5ftjjm", "fin-yalispor-sale-7616544244049", 258682, "SALE", 287425, 28743, 0, null],
  ["cmq81gf6e00019235478g8zvo", "cmq81gf6e00059235r5aox2yo", "fin-yalispor-sale-7616662864209", 166410, "SALE", 184900, 18490, 0, null],
  ["cmq81gf6e00019235478g8zvo", "cmq81gf6f00069235kl0ns2z6", "fin-yalispor-sale-7617517617489", 166410, "SALE", 184900, 18490, 0, null],
  ["cmq81gf6e00019235478g8zvo", "cmq81gf6f00079235updn5gnq", "fin-yalispor-sale-7623637467473", 304428, "SALE", 369900, 55485, 9987, null],
  ["cmq81gf6e00019235478g8zvo", "cmq81gf6f00089235vf4mfv9t", "fin-yalispor-sale-7624331198801", 370268, "SALE", 449900, 67485, 12147, null],
  ["cmq81gf6e00019235478g8zvo", "cmq81gf6f000992355et5bhut", "fin-yalispor-sale-7624338768209", 370268, "SALE", 449900, 67485, 12147, null],
  ["cmq81gf6e00019235478g8zvo", "cmq81gf6f000a923562tf2s4b", "fin-yalispor-sale-7648157270353", 724158, "SALE", 879900, 131985, 23757, null],
  ["cmq81gf6e00019235478g8zvo", "cmq81gf6f000b9235yvrsht11", "fin-yalispor-sale-7648256622929", 323797, "SALE", 393435, 59015, 10623, null],
  ["cmq81gf6e00019235478g8zvo", "cmq81gf6f000c9235dfuq2w8h", "fin-yalispor-sale-7648297222481", 279738, "SALE", 339900, 50985, 9177, null],
  ["cmq81gf6e00019235478g8zvo", "cmq81gf6f000d9235nc19e5z0", "fin-yalispor-sale-7670902686033", 710463, "SALE", 863260, 129489, 23308, null],
  ["cmq81gf6e00019235478g8zvo", "cmq81gf6f000e9235lqkn04zl", "fin-yalispor-sale-7709129507153", 82, "SALE", 100, 15, 3, null],
  ["cmq86fqre001c8535mfuop5bu", "cmq86fqrf001e8535toma9vh8", "fin-sporjinal-sale-1001", 11110, "SALE", 13500, 2025, 365, null],
  ["cmq86fqre001c8535mfuop5bu", "cmq86fqrf001f8535we4hgyhk", "fin-sporjinal-sale-7616544244049", 345578, "SALE", 419900, 62985, 11337, null],
  ["cmq86fqre001c8535mfuop5bu", "cmq86fqrf001g85359f3nzdse", "fin-sporjinal-sale-7616676626769", 279738, "SALE", 339900, 50985, 9177, null],
  ["cmq86fqre001c8535mfuop5bu", "cmq86fqrf001h85359u66cp8d", "fin-sporjinal-sale-7616891552081", 232760, "SALE", 263900, 26390, 4750, null],
  ["cmq86fqre001c8535mfuop5bu", "cmq86fqrf001i85356p9mlq48", "fin-sporjinal-sale-7621834670417", 299792, "SALE", 339900, 33990, 6118, null],
  ["cmq86fqre001c8535mfuop5bu", "cmq86fqrf001j8535sbzv9tro", "fin-sporjinal-sale-7623637467473", 232760, "SALE", 263900, 26390, 4750, null],
  ["cmq86fqre001c8535mfuop5bu", "cmq86fqrf001k8535siixmr9f", "fin-sporjinal-sale-7627251286353", 299792, "SALE", 339900, 33990, 6118, null],
  ["cmq86fqre001c8535mfuop5bu", "cmq86fqrf001l853554ingjat", "fin-sporjinal-sale-7627966185809", 485012, "SALE", 549900, 54990, 9898, null],
  ["cmq86fqre001c8535mfuop5bu", "cmq86fqrf001m8535dh80h78f", "fin-sporjinal-sale-7629033275729", 255692, "SALE", 289900, 28990, 5218, null],
  ["cmq86fqre001c8535mfuop5bu", "cmq86fqrf001n8535tlaep4sl", "fin-sporjinal-sale-7629150519633", 485012, "SALE", 549900, 54990, 9898, null],
  ["cmq86fqre001c8535mfuop5bu", "cmq86fqrf001o85357zeufh71", "fin-sporjinal-sale-7629174735185", 485012, "SALE", 549900, 54990, 9898, null],
  ["cmq86fqre001c8535mfuop5bu", "cmq86fqrf001p8535y029gw8y", "fin-sporjinal-sale-7629421740369", 440912, "SALE", 499900, 49990, 8998, null],
  ["cmq86fqre001c8535mfuop5bu", "cmq86fqrg001q8535v29ppt8k", "fin-sporjinal-sale-7629663437137", 485012, "SALE", 549900, 54990, 9898, null],
  ["cmq86fqre001c8535mfuop5bu", "cmq86fqs2001r8535q6w2cvx5", "fin-sporjinal-sale-7630297235793", 485012, "SALE", 549900, 54990, 9898, null],
  ["cmq86fqre001c8535mfuop5bu", "cmq86fqs2001s8535gd8xp0yf", "fin-sporjinal-sale-7630854259025", 485012, "SALE", 549900, 54990, 9898, null],
  ["cmq86fqre001c8535mfuop5bu", "cmq86fqs2001t8535m21pbb8e", "fin-sporjinal-sale-7630895448401", 485012, "SALE", 549900, 54990, 9898, null],
  ["cmq86fqre001c8535mfuop5bu", "cmq86fqs2001u8535d8jwuclr", "fin-sporjinal-sale-7648157270353", 776072, "SALE", 879900, 87990, 15838, null],
  ["cmq86fqre001c8535mfuop5bu", "cmq86fqs2001v8535u3lul9zs", "fin-sporjinal-sale-7693738639697", 872915, "SALE", 989700, 98970, 17815, null],
  ["cmq86fqre001c8535mfuop5bu", "cmq86fqs2001w8535g54qr6ah", "fin-sporjinal-sale-7715165471057", 299792, "SALE", 339900, 33990, 6118, null],
  ["cmq86fqre001c8535mfuop5bu", "cmq86fqs2001x8535xyxfdsy5", "fin-sporjinal-sale-7721664971089", 485012, "SALE", 549900, 54990, 9898, null],
  ["cmq86fqre001c8535mfuop5bu", "cmq86fqs2001y85355fiiz4oc", "fin-sporjinal-sale-7721711993169", 409918, "SALE", 499900, 74985, 14997, null],
  ["cmqrmp4ij000l8l3oe9afyci2", "cmqrmp4ij000n8l3oa171hrgb", "fin-yalispor-sale-7817723773265", 303391, "SALE", 369990, 55499, 11100, null],
  ["cmqrmp4ij000l8l3oe9afyci2", "cmqrmp4ij000o8l3o2b2i3hz9", "fin-yalispor-sale-7817723773265-alloc-sporjinal-7817723773265", 242638, "SALE", 295900, 44385, 8877, null],
  ["cmqrmp4ij000l8l3oe9afyci2", "cmqrmp4ij000p8l3opdwko2ks", "fin-yalispor-sale-7819093737809", 82, "SALE", 100, 15, 3, null],
  ["cmqrmp4ij000l8l3oe9afyci2", "cmqrmp4ij000q8l3o2ltomcbm", "fin-yalispor-refund-1081931956561", -82, "REFUND", 100, -15, -3, null],
  ["cmqrmp4ij000l8l3oe9afyci2", "cmqrmp4ij000r8l3o9i1gm8bg", "fin-yalispor-sale-7820643041617-alloc-split-alloc-yalispor-7820643041617-17dd50a2a7a488b5", 345506, "SALE", 421350, 63203, 12641, null],
  ["cmqrmp4ij000l8l3oe9afyci2", "cmqrmp4ij000s8l3oowgk9pff", "fin-yalispor-refund-1082083541329-alloc-split-alloc-yalispor-7820643041617-17dd50a2a7a488b5", -345506, "REFUND", 421350, -63203, -12641, null],
  ["cmqrmp4ij000l8l3oe9afyci2", "cmqrmp4ij000t8l3on2oyckqt", "fin-yalispor-refund-1074562957649", -302738, "REFUND_ADJUSTMENT", 302738, 0, 0, "cmqrmp4ip000w8l3ojnnxlcuc"],
  ["cmqrmp4ij000l8l3oe9afyci2", "cmqrmp4ij000u8l3oaumrqfhg", "fin-yalispor-refund-1001", -10800, "REFUND_ADJUSTMENT", 10800, 0, 0, "cmqrmp4l000108l3oxvairz4f"],
] as const;

export const payoutMembers = [
  ["cmp4ankmo00016p21ydlzuotx", "cmp4ankmo00036p21ukenucoc", "fin-yalispor-sale-1001", 10800],
  ["cmp4ankmo00016p21ydlzuotx", "cmp4ankmo00046p21scvcqscu", "fin-yalispor-sale-7616544244049", 258682],
  ["cmp4ankmo00016p21ydlzuotx", "cmp4ankmo00056p211vewtr67", "fin-yalispor-sale-7616662864209", 166410],
  ["cmp4ao8r700076p21v255xnqo", "cmp4ao8r700096p21zyk6rueu", "fin-sporjinal-sale-1001", 11110],
  ["cmp4ao8r700076p21v255xnqo", "cmp4ao8r7000a6p21g5yu5gvp", "fin-sporjinal-sale-7616544244049", 345578],
  ["cmp4ao8r700076p21v255xnqo", "cmp4ao8r7000b6p21azeuj25i", "fin-sporjinal-sale-7616676626769", 279738],
  ["cmp4ao8r700076p21v255xnqo", "cmp4ao8r7000c6p21k0pqf7ul", "fin-sporjinal-sale-7616891552081", 232760],
] as const;

export const settlementTotals = [
  ["cmq81gf6e00019235478g8zvo","yalispor","APPROVED",4415520,0,628867,101149,3685504],
  ["cmq86fqre001c8535mfuop5bu","sporjinal","APPROVED",9879300,0,1051590,190783,8636927],
  ["cmqrmp4ij000l8l3oe9afyci2","yalispor","DRAFT",1087340,421450,99884,19977,232491],
] as const;

export const payoutTotals = [
  ["cmp4ankmo00016p21ydlzuotx","yalispor",484325,48433,0,435892],
  ["cmp4ao8r700076p21v255xnqo","sporjinal",1037200,142385,25629,869186],
] as const;
