// SPDX-License-Identifier: MIT
// Devnet test program. Only accepts a synthetic six-decimal mint.
// All payouts are pullable by anyone, exclusively to the recorded owner.
typedef unsigned char u8;
typedef unsigned short u16;
typedef unsigned int u32;
typedef unsigned long long u64;
typedef struct {
  u64 a, b, c, d;
} Key;
typedef struct {
  Key *key;
  u64 *lamports, len;
  u8 *data;
  Key *owner;
  u64 rent_epoch;
  u8 signer, writable, executable;
} Account;
typedef struct {
  Key *key;
  u8 writable, signer;
} Meta;
typedef struct {
  Key *pid;
  Meta *meta;
  u64 count;
  u8 *data;
  u64 size;
} Ix;
typedef struct {
  void *ptr;
  u64 size;
} Slice;
extern u64 sol_create_program_address(Slice *, u64, Key *, Key *);
extern u64 sol_get_clock_sysvar(u64 *);
extern u64 sol_invoke_signed_c(Ix *, Account *, u64, Slice *, u64);
extern u64 sol_sha256(Slice *, u64, Key *);
#define INLINE static inline __attribute__((always_inline))
#define CHECK(x, err)                                                          \
  do {                                                                         \
    if (!(x))                                                                  \
      return (err);                                                            \
  } while (0)
#define MAGIC 0x3150475353454c55ULL
#define SPACE 704
#define TIMEOUT 300
#define MATCH 90
#define EPOCH 14400
enum { NOTHING, FLIP, RPS, DRAW, KART, DICE, JACKPOT };
enum { INIT, JOIN, PRESS, COMMIT, REVEAL, REQUEST, FINALIZE, PAY, FAUCET };
enum { OPEN, ACTIVE, REFUND, PRIZE };
typedef struct {
  u64 tag;
  Key vault;
  u64 stake, end, lock, fee;
  u16 eliminated, winners, paid, roll;
  u8 game, cap, count, side, bump, phase, hands[2], committed, fee_paid;
  u8 bound, reserved[5];
  Key player[16], commitment[2], sample;
} Round;
_Static_assert(sizeof(Round) == SPACE, "state size");
// Jackpot v2 extends the legacy prefix. count = tickets, reserved[0] = wallets.
// Ticket numbers remain stable on top-up. Each wallet has a single refund claim.
typedef struct {
  Round header;
  Key wallets[200];
  u8 quantities[200], claimed[200], ticket_owner[200];
} Draw;
_Static_assert(sizeof(Draw) == 7704, "draw size");
_Static_assert(sizeof(Account) == 56, "account ABI");
INLINE int same(const Key *x, const Key *y) {
  return x->a == y->a && x->b == y->b && x->c == y->c && x->d == y->d;
}
INLINE void copy_key(Key *x, const Key *y) {
  x->a = y->a;
  x->b = y->b;
  x->c = y->c;
  x->d = y->d;
}
INLINE int token(const Key *k) {
  return k->a == 0x93a165d7e1f6dd06ULL && k->b == 0xac79ebce46e1cbd9ULL &&
         k->c == 0x91375b5fed85b41cULL && k->d == 0xa900ff7e85f58c3aULL;
}
INLINE int mock_mint(const Key *k) {
  return k->a == 0xff2759560925f27dULL && k->b == 0xa8d6868f2e75a6feULL &&
         k->c == 0x454f5ae0b6a47bf2ULL && k->d == 0xa31f4449a0f71ee9ULL;
}
#include "fee.h"
INLINE int fee_owner(const Key *k) {
  return k->a == FEE_0 && k->b == FEE_1 &&
         k->c == FEE_2 && k->d == FEE_3;
}
INLINE int orao(const Key *k) {
  return k->a == 0xd1b491fa1ab14707ULL && k->b == 0xdac1ba0e7bf222f9ULL &&
         k->c == 0x4ff3bea429213bb2ULL && k->d == 0x78fccef5587ba432ULL;
}
INLINE int spl_account(Account *a, Key *mint) {
  return a->writable && a->len == 165 && token(a->owner) &&
         same((Key *)a->data, mint) && a->data[108] == 1;
}
INLINE u32 bits(u32 x) {
  u32 count = 0;
  for (u32 i = 0; i < 16; i++)
    count += (x >> i) & 1;
  return count;
}
INLINE u32 duration(u8 g) {
  if (g == NOTHING)
    return 60;
  if (g == FLIP)
    return 5;
  if (g == RPS)
    return 30;
  if (g == DRAW)
    return 10;
  if (g == KART)
    return 12;
  return 6;
}
INLINE void finish(Round *r, u16 wins) {
  r->phase = wins ? PRIZE : REFUND;
  r->winners = wins;
  u64 gross = r->stake * r->count;
  r->fee =
      wins ? gross / (r->game == DRAW || r->game == JACKPOT ? 200 : 500) : 0;
}
// Heap scratch is private to an invocation.
typedef struct {
  Account a[7];
  u64 clock[5];
  Key pda, hash;
  Slice seeds[2], group, input[4];
  Meta meta[5];
  Ix ix;
  u8 data[40];
} Scratch;
u64 entrypoint(u8 *p) {
  Scratch *h = (Scratch *)0x300000000ULL;
  Account *a = h->a;
  u64 n = *(u64 *)p;
  CHECK(n && n <= 7, 1);
  p += 8;
  for (u64 i = 0; i < n; i++) {
    CHECK(p[0] == 255, 2);
    Account *v = a + i;
    v->signer = p[1];
    v->writable = p[2];
    v->executable = p[3];
    v->key = (Key *)(p + 8);
    v->owner = (Key *)(p + 40);
    v->lamports = (u64 *)(p + 72);
    v->len = *(u64 *)(p + 80);
    v->data = p + 88;
    p = (u8 *)(((u64)v->data + v->len + 10240 + 7) & ~7ULL);
    v->rent_epoch = *(u64 *)p;
    p += 8;
  }
  u64 len = *(u64 *)p;
  CHECK(len > 0 && len <= 35, 3);
  u8 *d = p + 8, op = d[0];
  Key *pid = (Key *)(d + len);
  // No value. This instruction can only mint the dedicated devnet token.
  if (op == FAUCET) {
    CHECK(n == 5 && len == 2 && a[4].signer && a[0].writable &&
              mock_mint(a[0].key) && token(a[0].owner) && token(a[3].key) &&
              a[3].executable && spl_account(a + 1, a[0].key) &&
              same((Key *)(a[1].data + 32), a[4].key),
          41);
    h->seeds[0] = (Slice){a->key, 32};
    h->seeds[1] = (Slice){d + 1, 1};
    CHECK(!sol_create_program_address(h->seeds, 2, pid, &h->pda) &&
              same(a[2].key, &h->pda),
          42);
    h->group = (Slice){h->seeds, 2};
    h->data[0] = 14; // SPL MintToChecked, 2000 test tokens
    for (u32 j = 0; j < 8; j++)
      h->data[1 + j] = 2000000000ULL >> (j * 8);
    h->data[9] = 6;
    h->meta[0] = (Meta){a->key, 1, 0};
    h->meta[1] = (Meta){a[1].key, 1, 0};
    h->meta[2] = (Meta){a[2].key, 0, 1};
    h->ix = (Ix){a[3].key, h->meta, 3, h->data, 10};
    return sol_invoke_signed_c(&h->ix, a, n, &h->group, 1);
  }
  int large = a->len == sizeof(Draw);
  Draw *draw = (Draw *)a->data;
  CHECK(a->writable && (large || a->len == SPACE) && same(a->owner, pid), 4);
  Round *r = (Round *)a->data;
  CHECK(!sol_get_clock_sysvar(h->clock), 5);
  u64 t = h->clock[4];
  CHECK(t < 100000000000ULL, 6);
  if (op == INIT) {
    CHECK(n == 5 && (len == 6 || len == 8) && a->signer && !r->tag, 7);
    for (u32 i = 0; i < a->len / 8; i++)
      CHECK(!((u64 *)r)[i], 8);
    u8 g = d[1], cap = d[2], tier = d[3];
    CHECK(g <= JACKPOT && d[4] < 2 && tier < 3, 9);
    int duel = g == FLIP || g == RPS || g == DICE;
    CHECK(large == (g == JACKPOT), 10);
    if (duel) {
      CHECK(len == 8 && !tier && cap == 2, 44);
      u32 units = (u32)d[6] | ((u32)d[7] << 8);
      CHECK(units >= 250 && units <= 10000, 45);
      r->stake = (u64)units * 1000000ULL;
    } else {
      CHECK(len == 6, 44);
      r->stake = tier == 0 ? 100000000ULL : tier == 1 ? 500000000ULL : 1000000000ULL;
    }
    if (g == JACKPOT) {
      CHECK(cap == 200 && !tier && !d[4], 10);
    } else if (g == DRAW) {
      CHECK(cap == 4 || cap == 8 || cap == 16, 11);
    } else
      CHECK(cap == ((g == NOTHING || g == KART) ? 4 : 2), 12);
    r->tag = MAGIC;
    r->game = g;
    r->cap = cap;
    r->side = d[4];
    r->bump = d[5];
    r->lock = g == JACKPOT ? (t / EPOCH + 1) * EPOCH : t + MATCH;
    r->end = r->lock;
    r->hands[0] = r->hands[1] = 3;
    copy_key(&r->vault, a[1].key);
  }
  CHECK(r->tag == MAGIC && r->count <= r->cap &&
            (large ? r->game == JACKPOT && r->cap == 200 && r->reserved[0] <= r->count
                   : r->cap <= 16), 13);
  u8 g = r->game, m = r->count;
  u32 wallets = large ? r->reserved[0] : m;
  u32 all = large ? 0 : (1U << m) - 1;
  if (op == PRESS || op == COMMIT || op == REVEAL) {
    CHECK(n == 2 && len >= 2 && d[1] < m && a[1].signer && r->phase == ACTIVE &&
              t < r->end,
          14);
    u8 i = d[1];
    CHECK(same(a[1].key, &r->player[i]), 15);
    if (op == PRESS) {
      CHECK(len == 2 && g == NOTHING && !(r->eliminated & (1U << i)), 16);
      r->eliminated |= 1U << i;
      u32 live = all & ~r->eliminated;
      if (bits(live) == 1)
        finish(r, live);
      return 0;
    }
    CHECK(g == RPS && i < 2, 17);
    if (op == COMMIT) {
      CHECK(len == 34 && t < r->end - 15 && !(r->committed & (1U << i)), 18);
      copy_key(&r->commitment[i], (Key *)(d + 2));
      r->committed |= 1U << i;
      return 0;
    }
    CHECK(len == 35 && t >= r->end - 15 && d[2] < 3 && r->hands[i] == 3 &&
              (r->committed & (1U << i)),
          19);
    h->input[0] = (Slice){a->key, 32};
    h->input[1] = (Slice){a[1].key, 32};
    h->input[2] = (Slice){d + 2, 33};
    CHECK(!sol_sha256(h->input, 3, &h->hash) &&
              same(&h->hash, &r->commitment[i]),
          20);
    r->hands[i] = d[2];
    return 0;
  }
  if (op == FINALIZE || op == REQUEST) {
    CHECK(r->phase < REFUND && t >= r->end, 21);
    if (op == REQUEST) {
      CHECK(n == 7 && len == 33 && a[1].signer && a[1].writable &&
                orao(a[6].key) && a[6].executable && !r->bound,
            24);
      CHECK(g != RPS && g != NOTHING &&
                (g == JACKPOT ? wallets >= 4 : r->phase == ACTIVE) &&
                t < r->end + TIMEOUT,
            25);
      // ORAO v2 requires a new request. The request address is fixed by
      // the CPI before a result exists and cannot be changed later.
      h->data[0] = 38;
      h->data[1] = 151;
      h->data[2] = 209;
      h->data[3] = 6;
      h->data[4] = 195;
      h->data[5] = 102;
      h->data[6] = 28;
      h->data[7] = 217;
      copy_key((Key *)(h->data + 8), (Key *)(d + 1));
      for (u32 j = 0; j < 5; j++)
        h->meta[j] = (Meta){a[j + 1].key, j < 4, j == 0};
      h->ix = (Ix){a[6].key, h->meta, 5, h->data, 40};
      copy_key(&r->sample, a[4].key);
      r->bound = 1;
      return sol_invoke_signed_c(&h->ix, a, n, &h->group, 0);
    }
    CHECK(len == 1 && n == (r->bound ? 2 : 1), 22);
    if ((g == JACKPOT && wallets < 4) || (g != JACKPOT && r->phase == OPEN)) {
      finish(r, 0);
      return 0;
    }
    if (g == NOTHING) {
      finish(r, r->eliminated ? (all & ~r->eliminated) : 0);
      return 0;
    }
    if (g == RPS) {
      u8 x = r->hands[0], y = r->hands[1];
      finish(r, x == y                   ? 0
                : x == 3                 ? 2
                : y == 3                 ? 1
                : (x + 3U - y) % 3U == 1 ? 1
                                         : 2);
      return 0;
    }
    if (!r->bound) {
      CHECK(t >= r->end + TIMEOUT, 23);
      finish(r, 0);
      return 0;
    }
    u8 *vrf = a[1].data;
    CHECK(same(&r->sample, a[1].key) && orao(a[1].owner) && a[1].len >= 73 &&
              *(u64 *)vrf == 0xe2bf56e3d7b8ef8bULL,
          39);
    if (vrf[8] == 0) {
      CHECK(t >= r->end + TIMEOUT, 23);
      finish(r, 0);
      return 0;
    }
    CHECK(vrf[8] == 1 && a[1].len >= 137, 40);
    h->input[0] = (Slice){a->key, 32};
    h->input[1] = (Slice){vrf + 73, 64};
    CHECK(!sol_sha256(h->input, 2, &h->hash), 26);
    u64 range = g == DICE ? 36 : m;
    u64 value = h->hash.a;
    if (value > (~0ULL - ((~0ULL % range + 1) % range))) {
      finish(r, 0);
      return 0;
    }
    u32 roll = value % range;
    r->roll = roll;
    if (large)
      finish(r, 1U + draw->ticket_owner[roll]); // 1-based owner index, not a bit mask
    else if (g == DICE)
      finish(r, roll / 6 == roll % 6 ? 0 : roll / 6 > roll % 6 ? 1 : 2);
    else
      finish(r, 1U << (g == FLIP ? (roll ^ r->side) : roll));
    return 0;
  }
  CHECK(op == INIT || op == JOIN || op == PAY, 28);
  CHECK(n >= 5 && token(a[4].key) && a[4].executable && mock_mint(a[3].key) &&
            token(a[3].owner) && a[3].len == 82 && a[3].data[44] == 6 &&
            a[3].data[45],
        29);
  h->seeds[0] = (Slice){a->key, 32};
  h->seeds[1] = (Slice){&r->bump, 1};
  CHECK(!sol_create_program_address(h->seeds, 2, pid, &h->pda) &&
            same(a[2].key, &h->pda),
        30);
  u8 *vault = a[1].data;
  CHECK(same(&r->vault, a[1].key) && spl_account(a + 1, a[3].key) &&
            same((Key *)(vault + 32), &h->pda) && !*(u32 *)(vault + 72) &&
            !vault[109] && !vault[129],
        31);
  if (op == INIT)
    return 0;
  CHECK(n >= 6 && spl_account(a + 5, a[3].key), 32);
  Key *owner = (Key *)(a[5].data + 32);
  u64 amount = r->stake;
  if (op == JOIN) {
    CHECK(n == 7 && len == (large ? 2 : 1) && r->phase == OPEN && t < r->lock && m < r->cap &&
              a[6].signer && same(owner, a[6].key),
          33);
    if (large) {
      u32 qty = d[1];
      CHECK(qty && qty <= 5 && m + qty <= 200, 46);
      u32 i = 0;
      while (i < wallets && !same(owner, &draw->wallets[i])) i++;
      CHECK(i < 200 && draw->quantities[i] + qty <= 5, 47);
      if (i == wallets) {
        copy_key(&draw->wallets[i], owner);
        r->reserved[0] = wallets + 1;
      }
      draw->quantities[i] += qty;
      for (u32 j = 0; j < qty; j++) draw->ticket_owner[m+j] = i;
      r->count = m + qty;
      amount *= qty;
    } else {
      for (u32 i = 0; i < m; i++)
        CHECK(!same(owner, &r->player[i]), 34);
      copy_key(&r->player[m], owner);
      r->count = m + 1;
    }
    if (m + 1 == r->cap && g != JACKPOT) {
      r->phase = ACTIVE;
      r->end = t + duration(g);
    }
  } else {
    CHECK(n == 6 && len == 2 && r->phase >= REFUND, 35);
    u8 i = d[1];
    if (i == (large ? 255 : 16)) {
      CHECK(r->fee && !r->fee_paid && fee_owner(owner), 36);
      amount = r->fee;
      r->fee_paid = 1;
    } else if (large) {
      CHECK(i < wallets && !draw->claimed[i] && same(owner, &draw->wallets[i]), 37);
      if (r->phase == PRIZE) {
        CHECK(r->winners == i+1, 38);
        amount = r->stake * m - r->fee;
      } else amount *= draw->quantities[i];
      draw->claimed[i] = 1;
      r->paid++;
    } else {
      CHECK(i < m && same(owner, &r->player[i]) && !(r->paid & (1U << i)), 37);
      if (r->phase == PRIZE) {
        CHECK(r->winners & (1U << i), 38);
        u64 net = r->stake * m - r->fee;
        u32 k = bits(r->winners), rank = bits(r->winners & ((1U << i) - 1));
        amount = net / k + (rank < net % k);
      }
      r->paid |= 1U << i;
    }
  }
  // SPL TransferChecked. Account changes roll back if the CPI fails.
  h->data[0] = 12;
  for (u32 j = 0; j < 8; j++)
    h->data[1 + j] = amount >> (j * 8);
  h->data[9] = 6;
  h->meta[0] = (Meta){a[op == JOIN ? 5 : 1].key, 1, 0};
  h->meta[1] = (Meta){a[3].key, 0, 0};
  h->meta[2] = (Meta){a[op == JOIN ? 1 : 5].key, 1, 0};
  h->meta[3] = (Meta){a[op == JOIN ? 6 : 2].key, 0, 1};
  h->ix = (Ix){a[4].key, h->meta, 4, h->data, 10};
  h->group = (Slice){h->seeds, 2};
  return sol_invoke_signed_c(&h->ix, a, n, &h->group, op == PAY);
}
