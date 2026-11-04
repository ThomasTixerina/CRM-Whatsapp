// Entorno de tests: fija ENCRYPTION_KEY (32 bytes base64) para que crypto.ts
// pase su validación fail-fast al importarse en las pruebas.
process.env.ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
