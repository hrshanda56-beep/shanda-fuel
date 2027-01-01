import Link from 'next/link';
import { Card } from '@/design-system/primitives';
import { litresText, type DepotFuel } from '../sord';

/** Fuel NOIC has released that is still at a depot: shown beside the station's own tanks. */
export function DepotFuelCard({ fuel, href }: { fuel: DepotFuel[]; href: string }) {
  if (fuel.length === 0) return null;
  return (
    <Card as="section" className="panel" aria-labelledby="depot-fuel-title">
      <div className="panel-heading">
        <div>
          <h2 id="depot-fuel-title">At NOIC depots</h2>
          <p>Left on S-ORD numbers, for the whole company.</p>
        </div>
        <Link className="button button-secondary" href={href}>
          S-ORD numbers
        </Link>
      </div>
      <div className="form-stack">
        {fuel.map((item) => (
          <div key={`${item.depotName}-${item.fuelType}`}>
            <strong>{`${litresText(item.leftLitres)} L`}</strong>
            <div>{`${item.depotName} · ${item.fuelType}`}</div>
          </div>
        ))}
      </div>
    </Card>
  );
}
