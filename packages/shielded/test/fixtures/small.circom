pragma circom 2.2.3;

// The circuit behind small.wasm and small.zkey, which groth16.test.ts proves: two chains of squares over secret inputs.
template Small(n) {
    signal input start[2];
    signal input add;
    signal output end[2];

    signal chain[2][n + 1];
    for (var c = 0; c < 2; c++) {
        chain[c][0] <== start[c];
        for (var i = 0; i < n; i++) {
            chain[c][i + 1] <== (chain[c][i] + 3 * add) * chain[c][i] - i;
        }
    }
    for (var c = 0; c < 2; c++) {
        end[c] <== chain[c][n] * chain[1 - c][1];
    }
}

component main {public [add]} = Small(20);
