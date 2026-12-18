export interface RowLocator {
  reveal(index: number): void
}

export class RowError extends Error {
  readonly index: number

  constructor(index: number, message: string) {
    super('第 ' + (index + 1) + ' 行' + message)
    this.index = index
  }
}

export function checkRows<T>(locator: RowLocator | undefined, validate: () => T): T {
  try {
    return validate()
  } catch (error) {
    if (error instanceof RowError) locator?.reveal(error.index)
    throw error
  }
}
