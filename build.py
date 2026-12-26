"""Minimal single-section, SBPF v3 test linker. Reject unsupported relocations."""

import struct, subprocess, pathlib, hashlib, ziglang
from elftools.elf.elffile import ELFFile

P = pathlib.Path
zig = P(ziglang.__file__).parent / "zig"
subprocess.run(
    [
        str(zig),
        "cc",
        "-target",
        "bpfel-freestanding",
        "-Os",
        "-g0",
        "-Wall",
        "-Werror",
        "-fno-stack-protector",
        "-fno-builtin",
        "-fno-unwind-tables",
        "-fno-asynchronous-unwind-tables",
        "-nostdinc",
        "-c",
        "program.c",
        "-o",
        "program.o",
    ],
    check=True,
)
with open("program.o", "rb") as f:
    obj = ELFFile(f)
    code = bytearray(obj.get_section_by_name(".text").data())
    symbols = obj.get_section_by_name(".symtab")
    assert symbols.get_symbol_by_name("entrypoint")[0]["st_value"] == 0
    calls = []
    for s in obj.iter_sections():
        if s["sh_flags"] & 2 and s["sh_size"] and s.name != ".text":
            raise ValueError(s.name)
        if s.name == ".rel.text":
            for r in s.iter_relocations():
                pos = r["r_offset"]
                name = symbols.get_symbol(r["r_info_sym"]).name
                assert name in {
                    "sol_get_clock_sysvar",
                    "sol_create_program_address",
                    "sol_invoke_signed_c",
                    "sol_sha256",
                }, name
                assert r["r_info_type"] == 10 and code[pos] == 0x85
                code[pos + 1] = 0
                struct.pack_into("<i", code, pos + 4, -1)
                calls.append((pos, name))
# SBPF v3 has one executable segment. Resolve named calls at build time.
import mmh3

for pos, name in calls:
    struct.pack_into("<I", code, pos + 4, mmh3.hash(name, signed=False))
base = 1 << 32
elf = bytearray(120) + code
# Keep a fixed-size upload for the devnet release buffer.
assert len(elf) <= 16976
elf.extend(bytes(16976 - len(elf)))
struct.pack_into(
    "<16sHHIQQQIHHHHHH",
    elf,
    0,
    b"\x7fELF\x02\x01\x01",
    3,
    247,
    1,
    base,
    64,
    0,
    3,
    64,
    56,
    1,
    0,
    0,
    0,
)
struct.pack_into("<IIQQQQQQ", elf, 64, 1, 1, 120, base, base, len(code), len(code), 8)
P("arcade.so").write_bytes(elf)
print(len(elf), "bytes", hashlib.sha256(elf).hexdigest())
