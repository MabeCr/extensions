# Synthetic LoTW signing fixtures

`certificate.pem` is a synthetic certificate with no ARRL authority, and
`key.pem` its public synthetic key. Use them only in offline tests with a
simulated host.

`certificate.json` is that certificate as the app stores it for a
`certificate` account field, read from `synthetic-current.p12` (password
`ferry-fixture`) by the app's own PKCS#12 reader. The tests sign with
`key.pem` where the app would sign with the key it keeps.
`synthetic-current.p12` itself stands for what an account saved by 0.1 holds.

The backup is a byte-for-byte copy of `fixtures/signing/current.p12` from the
project this signing code is adapted from (see
`assets/LoTW-SIGNING-NOTICE.txt`). The signature in `vector.json` was
generated independently with OpenSSL.
