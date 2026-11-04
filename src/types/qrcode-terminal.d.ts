// `qrcode-terminal` no publica tipos. Solo se usa para imprimir el QR de
// emparejamiento de Baileys en la terminal del worker.
declare module "qrcode-terminal" {
  export function generate(
    text: string,
    options?: { small?: boolean },
    callback?: (qr: string) => void,
  ): void;
}
