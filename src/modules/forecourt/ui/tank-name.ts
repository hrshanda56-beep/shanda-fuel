type NamedTank = Readonly<{ tankId: string; code: string; productId: string; productName: string }>;

/**
 * What to call a tank on screen. The fuel name is enough on its own, but a station with two
 * tanks of the same fuel needs the tank's code too, or the two screens look identical.
 */
export function tankName(tank: NamedTank, tanks: readonly NamedTank[]): string {
  const shared = tanks.some(
    (other) => other.tankId !== tank.tankId && other.productId === tank.productId,
  );
  return shared && tank.code.trim() ? `${tank.productName} (${tank.code})` : tank.productName;
}
