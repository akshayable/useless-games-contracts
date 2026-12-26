"""Read-only. Quote account deposits at current mainnet rent, without any wallet."""

import json, sys, subprocess, pathlib

size = (
    pathlib.Path("arcade.so").stat().st_size if len(sys.argv) == 1 else int(sys.argv[1])
)


def quote(n):
    packet = {
        "jsonrpc": "2.0",
        "method": "getMinimumBalanceForRentExemption",
        "id": 1,
        "params": [n],
    }
    response = subprocess.check_output(
        [
            "curl",
            "-sSf",
            "--max-time",
            "20",
            "--retry",
            "2",
            "-H",
            "Content-Type: application/json",
            "https://api.mainnet-beta.solana.com",
            "--data",
            json.dumps(packet),
        ]
    )
    return json.loads(response)["result"]


def sol(n):
    return f"{n/1e9:.9f} SOL"


print("ELF bytes", size)
a, b, c, d, e, f = [
    quote(k) for k in (36, 45 + size, 37 + size, 45 + size * 2, 704, 165)
]
print("Program", sol(a), "ProgramData", sol(b), "upload buffer", sol(c))
print("Exact capacity", sol(a + b), "with separate buffer reserve", sol(a + b + c))
print("Twice the capacity", sol(a + d), "with separate buffer reserve", sol(a + d + c))
print("One round state plus token account", sol(e + f))
print(
    "Excludes transaction fees, priority fees, oracle, keeper, ATA and operational overhead."
)
