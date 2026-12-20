"""Build the offline international tender index from pinned, locally supplied files."""

import argparse
from datetime import date
import hashlib
import json
from pathlib import Path
import re
import tarfile


def verified(directory, name, digest):
    path = directory / name
    if hashlib.sha256(path.read_bytes()).hexdigest() != digest:
        raise ValueError(f"Source checksum mismatch: {name}")
    return path


def cldr_json(archive, member):
    with tarfile.open(archive, "r:gz") as package:
        return json.load(package.extractfile("package/" + member))


def build(directory):
    core = verified(directory, "cldr-core-49.0.0.tgz",
                    "085b1c7d83f00692505c79d575c21eea89534466eb3e70b455688851a45c87bc")
    numbers = verified(directory, "cldr-numbers-full-49.0.0.tgz",
                       "753da9481ac5c0d0566a23ab89c3945d7e4cb1dae6f6d5a87c0329a8640e7593")
    dinero = verified(directory, "dinero-iso4217.ts",
                      "51fe1054b5d75b630d6500cf58790dc833f609d07086c3be0dd32a73f3f68b21")
    data = cldr_json(core, "supplemental/currencyData.json")
    names = cldr_json(numbers, "main/zh/currencies.json")["main"]["zh"]["numbers"]["currencies"]
    # Only decimal definitions fit the game's integer minor units. Read constants without executing JS.
    exponents = dict(re.findall(r"code: '([A-Z]{3})',\s+base: 10,\s+exponent: (\d+),",
                                dinero.read_text(encoding="utf-8")))
    if len(exponents) != 164:
        raise ValueError("Unexpected Dinero.js definition format")

    regions = {}
    definitions = {}
    for country, entries in data["supplemental"]["currencyData"]["region"].items():
        if country in {"CN", "HK", "MO", "TW"}:
            continue
        for entry in entries:
            [(code, period)] = entry.items()
            if period.get("_tender") == "false":
                continue
            span = {"id": code, "from": date.fromisoformat(period["_from"]).isoformat()}
            if "_to" in period:
                span["to"] = date.fromisoformat(period["_to"]).isoformat()
            # Keep overlaps even when a historical currency has no reliable decimal definition.
            regions.setdefault(country, []).append(span)
            if code in exponents:
                definitions[code] = {
                    "name": names[code]["displayName"],
                    "symbol": names[code].get("symbol", code),
                    "precision": int(exponents[code]),
                }
    return {"definitions": definitions, "regions": regions}


def encode(index):
    groups = []
    for group, values in index.items():
        rows = [f'    "{key}": ' + json.dumps(value, ensure_ascii=False, separators=(",", ":"))
                for key, value in sorted(values.items())]
        groups.append('  "' + group + '": {\n' + ',\n'.join(rows) + '\n  }')
    return ('{\n' + ',\n'.join(groups) + '\n}\n').encode("utf-8")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("--check", action="store_true", help="verify without writing")
    args = parser.parse_args()
    output = Path(__file__).resolve().parents[2] / "src/domain/cities/currencyData.json"
    index = build(args.source)
    encoded = encode(index)
    if args.check:
        if output.read_bytes() != encoded:
            raise ValueError(f"Build differs: {output}")
    else:
        output.write_bytes(encoded)
    print("CLDR 49 / Dinero.js 2.0.2", len(index["regions"]), "regions,",
          len(index["definitions"]), "definitions,", len(encoded), "bytes,", hashlib.sha256(encoded).hexdigest())
