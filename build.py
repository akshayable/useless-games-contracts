"""Minimal single-section, SBPF v0 test linker. Reject unsupported relocations."""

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
        "-O2",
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
# Solana's v0 loader resolves named syscall relocations from the dynamic table.
text = 176
elf = bytearray(text) + code


def add(data):
    location = len(elf)
    elf.extend(data)
    elf.extend(bytes(-len(elf) % 8))
    return location


symbols = sorted(set(n for _, n in calls))
strings = bytearray(1)
syms = bytearray(24)
for name in symbols:
    syms += struct.pack("<IBBHQQ", len(strings), 0x10, 0, 0, 0, 0)
    strings += name.encode() + b"\0"
rel = b"".join(
    struct.pack("<QQ", text + off, ((symbols.index(name) + 1) << 32) | 10)
    for off, name in calls
)
symoff = add(syms)
stroff = add(strings)
reloff = add(rel)
dyn = b"".join(
    struct.pack("<QQ", tag, v)
    for tag, v in [
        (6, symoff),
        (11, 24),
        (5, stroff),
        (10, len(strings)),
        (17, reloff),
        (18, len(rel)),
        (19, 16),
        (0, 0),
    ]
)
dynoff = add(dyn)
names = b"\0.text\0.dynsym\0.dynstr\0.rel.dyn\0.dynamic\0.shstrtab\0"
st = add(names)
shoff = len(elf)
elf.extend(bytes(64))


def section(name, ty, flags, offset, size, link=0, info=0, stride=0):
    elf.extend(
        struct.pack(
            "<IIQQQQIIQQ",
            names.index(name),
            ty,
            flags,
            offset if flags else 0,
            offset,
            size,
            link,
            info,
            8,
            stride,
        )
    )


section(b".text", 1, 6, text, len(code))
section(b".dynsym", 11, 2, symoff, len(syms), 3, 1, 24)
section(b".dynstr", 3, 2, stroff, len(strings))
section(b".rel.dyn", 9, 2, reloff, len(rel), 2, 0, 16)
section(b".dynamic", 6, 2, dynoff, len(dyn), 3, 0, 16)
section(b".shstrtab", 3, 0, st, len(names))
struct.pack_into(
    "<16sHHIQQQIHHHHHH",
    elf,
    0,
    b"\x7fELF\x02\x01\x01",
    3,
    247,
    1,
    text,
    64,
    shoff,
    0,
    64,
    56,
    2,
    64,
    7,
    6,
)
struct.pack_into("<IIQQQQQQ", elf, 64, 1, 5, text, text, text, st - text, st - text, 8)
struct.pack_into(
    "<IIQQQQQQ", elf, 120, 2, 4, dynoff, dynoff, dynoff, len(dyn), len(dyn), 8
)
P("arcade.so").write_bytes(elf)
print(len(elf), "bytes", hashlib.sha256(elf).hexdigest())
