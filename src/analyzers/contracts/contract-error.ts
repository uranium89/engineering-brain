/** Error raised when a contract file cannot be parsed safely. */
export class ContractParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ContractParseError";
  }
}
