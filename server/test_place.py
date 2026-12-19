"""Lost, repeated and complete audio in a streamed viewing. Run: python test_place.py"""
import stream

S = stream.SR
sec = lambda n: b"\x01\x00" * int(n * S)


def send(seg, t0, pcm):
    out, heard = stream.place(seg, t0, pcm)
    seg["n"] += len(out) // 2
    return out, heard


seg = stream.new_segment(10)
assert send(seg, 10, sec(6)) == (sec(6), [10, 16])
out, heard = send(seg, 22, sec(6))                     # the 16-22 piece was lost
assert heard == [22, 28] and len(out) == 12 * S * 2 and out[: 12 * S] == bytes(12 * S)
assert send(seg, 22, sec(6)) == (b"", None)            # sent twice
assert send(seg, 27, sec(6))[1] == [28, 33]            # overlaps by 1 s
assert send(seg, 33.0004, sec(1))[0] == sec(1)         # rounding is not a gap
assert stream.heard_all([[0.5, 60], [61, 118]], 120)
assert not stream.heard_all([[0.5, 60], [70, 118]], 120)
assert not stream.heard_all([[0, 60]], 120) and not stream.heard_all([], 120)
print("ok")
