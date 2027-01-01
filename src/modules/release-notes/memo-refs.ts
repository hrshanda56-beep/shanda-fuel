/** "380.000" reads as "380", "12.500" as "12.5". */
export function plainQuantity(value: string): string {
  return value.includes('.') ? value.replace(/0+$/, '').replace(/\.$/, '') : value;
}
