# Vendored ML-KEM-768

`PureSwiftMLKEM768.swift` is vendored from [MLKEMNativeSwift](https://github.com/MarlonJD/MLKEMNativeSwift) (MIT).

The PWA stores ML-KEM-768 secret keys as the 2,400-byte FIPS 203 expanded decapsulation key. Apple CryptoKit can encapsulate to the matching 1,184-byte public key, but it cannot import or export that 2,400-byte secret. This vendored implementation keeps iOS interoperable with existing PWA vaults.
