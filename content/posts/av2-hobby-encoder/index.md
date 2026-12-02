+++
date = '2026-12-02T15:00:00+05:30'
draft = false
title = 'Inner Workings of an Image Encoder'
tags = ["video", "codecs", "av2", "encoding"]
+++

I have always wondered how a modern codec turns an image into bytes and back. Yes, there is the specification, videos on how the images are encoded, AI can even create an animated sequence that explains this -- but none of this actually tells you how optimized the stuff we take for granted really is. 2026 is a good time to use AI to learn this from the ground up, so I set out to build an image encoder from scratch. A small AV2 encoder: call it AV2-hobby[^av2]. The specification is huge and years of work have gone into it, so I cut the scope down: intra-only[^intra-only], 4:4:4[^chroma-subsampling], one frame at a time, which is all an image needs.
[^intra-only]: every block is predicted from its own neighbors, never from another frame, which is all a single image has anyway.
[^av2]: the codec after AV1, still being standardized by the Alliance for Open Media (AOM).
[^chroma-subsampling]: color is stored at full resolution, one color sample for every pixel, with no chroma subsampling.

It has one hard requirement: the AV2 reference decoder has to accept what it emits, bit for bit. This is what gets your images or video to actually playback seamlessly across devices, browsers, players etc.

The adherence is most of the work. Getting a standard decoder working, you're free to make whatever calls you want about how to spend bits, and that's the interesting part. That's where a codec's efficiency actually lives; how much time it takes and how much compression it provides. That is mostly a "search optimization" I wanted to really peek into.

So: one image, run through AV2-hobby and the AV2 reference[^av2-ref] encoder side by side, decoded and inspected the same way, so you can see the decisions instead of just reading about them. 
[^av2-ref]: AVM, the AOM reference encoder, and the yardstick new encoders are measured against.

## The test

One image to start: `baruch`, 968×1188, a Gustave Doré engraving from the AOMedia CTC[^ctc] test set, all ruled hatching, a robed scribe slumped against a brick wall. It's a 4:2:0 source; I upsample to 4:4:4 since that's the profile AV2-hobby targets. Both encoders spit out a real AV2 bitstream, and every grid you'll see below is read back out of the *decoded* stream with the reference's `inspect` tool. Nothing here is printed from my encoder's internals; it's what the decoder actually reconstructs.
[^ctc]: common test conditions, the standard images and knobs codec folks use so numbers actually compare.

I match them on quality, not on bytes. Sweep the quantizer, bisect my `qindex` until my Y-PSNR[^psnr] sits on the reference's, both land around 35.9 dB, and the only thing left to move is the file size. That's one row; the whole ladder is the curve beside it, five matched points from a badly crushed 25 dB to a basically transparent 47.
[^psnr]: a rough fidelity number in dB, higher is closer to the source.

{{< duo >}}
{{< spectable title="Matched quality · baruch" num="1" >}}
quantizer | qindex 129 | qp 135
bytes | 224,522 | 220,477
Y-PSNR (dB) | 35.821 | 35.982
superblocks | 80 | 80
leaf blocks | 18,311 | 23,276
avg block | 7.9 px | 7.0 px
max split depth | 5 | 5
{{< /spectable >}}
{{< rdcurve title="Rate-distortion sweep · baruch" xlabel="bits per pixel" ylabel="Y-PSNR (dB)" >}}
a | 0.2379 | 25.462
a | 0.8099 | 30.421
a | 1.5619 | 35.821
a | 2.4486 | 41.520
a | 3.4008 | 46.760
b | 0.2317 | 25.563
b | 0.7653 | 30.338
b | 1.5338 | 35.982
b | 2.4269 | 41.520
b | 3.4386 | 46.855
{{< /rdcurve >}}
{{< /duo >}}

So at matched quality mine is **1.018×** the size. About 4 KB heavier, on this one image, and it's the closest case in my whole test set. Read the curve horizontally and it says the same thing: at any given quality my point sits just to the right of the reference's, and on this image that horizontal gap (the extra bits per pixel) is thin the whole way up, nearly closing around 41 dB. That gap is basically the whole post; the rest is just working out where it comes from. And no, it's not a bug ... I did keep hoping.

Before the teardown, see the difference for yourself. This decodes both AV2 bitstreams live in your browser, mine with the hobby decoder and the reference's with the AVM reference decoder, then wipes between them on the same spot. Drag the divider, walk the quality ladder, or flip either encode against the pristine source to isolate the compression loss:

{{< av2compare caption="Live decode, both streams. **hobby vs AVM** is the iso-PSNR comparison from the table above, the byte counts are the real result. **hobby vs original** and **AVM vs original** wipe each decode against the source to show what the compression actually threw away. All decoded client-side from the raw `.obu` streams." >}}

## What it does to a frame

Every intra encoder does the same five things to every patch of the frame: cut it into blocks, predict each block from its neighbors, transform whatever the prediction got wrong, quantize that, and pack it with an entropy coder. The whole game is in the first two, the cutting and the predicting, because they decide how much "wrong" is even left to code. Four steps below, four pictures.

### 1. Superblocks

The frame starts as a fixed grid of 128×128 superblocks[^superblock]. Nothing clever happens yet, both encoders lay down the exact same grid. This image works out to 80 of them.
[^superblock]: the biggest coding unit; everything else is a subdivision of one.

{{< stagepair stage="superblocks" ext="jpg" caption="The engraving under its superblock grid: 80 squares, identical on both encoders. Every later decision happens inside one of these." generic="The superblock grid: fixed 128px squares, identical on both encoders." >}}

### 2. Partition

Now each superblock gets carved up. A flat wall and the hatched folds of a robe don't want the same block size, so the encoder keeps recursively splitting the square and pricing each option: leave the block whole, or split it and code the pieces, whichever costs fewer bits at the target quality.[^rd] Smaller blocks track detail better but cost more header bits, so splitting only pays where there's actually detail to track.
[^rd]: This is rate-distortion: minimize distortion + λ·rate. Everything below is scored this exact way; the λ falls out of the quantizer and sets what a bit is worth in units of error.

{{< stagepair stage="partition" ext="jpg" caption="The partition each encoder chose, colored by block size. Same image, same target quality. AV2-reference (right) cuts finer, packing more small blocks onto the hatching while leaving coarser blocks on the flat wall." generic="The partition each encoder chose, colored by block size. Same image, same target quality." >}}

As a distribution over the frame it's pretty stark:

{{< barcompare title="Block size (% of frame area)" >}}
a | 16px | 32.8
a | 8px  | 31.8
a | 32px | 29.7
a | 4px  | 5.7
b | 8px  | 48.6
b | 16px | 33.5
b | 32px | 12.5
b | 4px  | 4.7
b | 64px | 0.8
{{< /barcompare >}}

Split depth is just the same thing from the other side: from a 128px superblock, depth *d* is a 128/2ᵈ block, so my peak at 16px is depth 3 and the reference's at 8px is depth 4. Both bottom out at depth 5 (4px) at about the same share, but everything above that splits differently: the reference piles almost half the frame into 8px blocks (depth 4, 48.6%), while I spread more evenly across 32/16/8 and leave nearly a third of the area in big 32px blocks (29.7% against its 12.5%). It's the only one that climbs back up to depth 1 too, a full 64px block on the flattest wall. It chops the busy regions finer and leaves the flat ones coarser; I meet it in the middle at both ends.

Mine leans on 16px blocks, the reference on 8, and the reference ends up with 23,276 leaf blocks to my 18,311. It's happy to chop finer and eat the header bits, because it can afford the search. Two reasons it can:

- **More shapes.** I split a block in half or four ways (plus long 4:1 and 8:1 rectangular leaves). The reference also has the uneven three- and four-way splits, a 1:2:1 stack, a 1:2:4:1, so it can drop one fine slice right on an edge and leave the rest of the strip coarse without paying for a full quad-split. On hatched detail that's just rate I can't get back.
- **Cheaper search.** It prunes hopeless branches with little learned models, and when the same block shows up from a different split path in an equivalent neighbor context, it reuses the RD decision it already paid for instead of searching again. So it searches *more* shapes for *less* work.[^reuse-cache]

[^reuse-cache]: I actually prototyped that reuse cache and ripped it back out. I was keying on block geometry alone, and the reference keys on geometry *and* neighbor context, which was exactly the bit my flat key was missing.

### 3. One superblock, unfolded

Same superblock on both sides, opened up largest block to smallest:

{{< stagepair stage="recursion" ext="png" caption="A single superblock's partition tree, laid out coarse to fine. Same square, both encoders. The reference breaks the busy regions into more, smaller pieces than I do before it stops." generic="A single superblock's partition tree, laid out coarse to fine. Same square, both encoders." >}}

### 4. Predict, then transform

Inside each leaf block there are two calls to make. First the prediction: build the block's pixels out of already-decoded neighbors.[^intra-pred] Modes are things like copy-from-the-left (H), copy-from-above (V), flat average (DC), a diagonal ray at some angle (the D-modes), or a smooth gradient. Then the residual, whatever the prediction missed, goes through a transform (DCT or ADST) that squeezes it into a few coefficients, which get quantized and entropy-coded.
[^intra-pred]: you reconstruct the block from the row of pixels above it and the column to its left, the only samples that exist yet.

{{< stagepair stage="modes" ext="png" caption="Per-block intra mode on the same superblock, with the transform noted per block. Both lean on the vertical predictor here, tracking the near-vertical hatching, but the reference spreads the rest across the diagonal rays where I fall back to a flat average." generic="Per-block intra mode on the same superblock, with the transform noted per block." >}}

This is where the two really part ways:

{{< barcompare title="Intra mode (% of frame area)" collapse="6" >}}
a | DC       | 34.9
a | V        | 30.3
a | H        | 8.5
a | SMOOTH   | 7.4
a | SMOOTH_V | 6.7
a | SMOOTH_H | 4.5
a | PAETH    | 3.7
a | D157     | 1.1
a | D67      | 0.9
a | D203     | 0.7
a | D113     | 0.5
a | D135     | 0.5
a | D45      | 0.2
b | V        | 34.6
b | H        | 20.5
b | DC       | 14.1
b | D157     | 9.2
b | D67      | 5.0
b | D203     | 4.2
b | PAETH    | 3.8
b | D45      | 3.1
b | D113     | 2.9
b | D135     | 2.4
{{< /barcompare >}}

Both encoders read the near-vertical hatching and reach for the V predictor about a third of the time. The split is in what's left over. I fall back to DC, a flat average, on another third of the frame; the reference uses it far less (14.1%) and commits to a *direction* almost everywhere else, spilling the remainder across H and the whole fan of diagonal D-modes, angles I only offer a handful of. A directional guess that lands on the hatching leaves a smaller residual, which is fewer coefficients to code. Where I shrug and average, it picks a slope. On an image that's mostly ruled lines this is still my biggest single leak, it's just a narrower one here because the vertical hatching plays to a mode we both have.

The transform decisions split the same way. Two per block: which transform to use (type), and whether one covers the block or several tile it (size).

{{< chartgrid >}}
{{< barcompare title="Transform type (% of frame area)" collapse="6" >}}
a | DCT_DCT           | 43.5
a | ADST_ADST         | 16.2
a | V_ADST            | 8.5
a | V_DCT             | 7.2
a | ADST_FLIPADST     | 5.1
a | DCT_ADST          | 4.5
a | FLIPADST_ADST     | 4.4
a | ADST_DCT          | 4.2
a | H_ADST            | 2.1
a | FLIPADST_DCT      | 1.9
a | H_DCT             | 1.4
a | FLIPADST_FLIPADST | 0.8
a | DCT_FLIPADST      | 0.1
b | DCT_DCT   | 55.0
b | IDTX      | 12.9
b | ADST_DCT  | 10.4
b | DCT_ADST  | 8.9
b | ADST_ADST | 6.6
b | V_DCT     | 3.2
b | H_DCT     | 3.1
{{< /barcompare >}}
{{< barcompare title="Transform size (% of frame area)" collapse="6" >}}
a | 4×8   | 11.5
a | 32×32 | 10.8
a | 8×4   | 10.8
a | 8×8   | 9.4
a | 16×8  | 7.8
a | 16×16 | 7.8
a | 8×16  | 7.1
a | 4×4   | 5.7
a | 4×16  | 5.4
a | 16×4  | 4.7
a | 32×16 | 4.5
a | 32×8  | 4.3
a | 16×32 | 4.0
a | 8×32  | 2.8
b | 8×4   | 18.7
b | 4×8   | 15.8
b | 8×8   | 14.0
b | 16×4  | 11.4
b | 16×8  | 7.0
b | 4×16  | 6.0
b | 4×4   | 4.7
b | 8×16  | 4.7
b | 16×16 | 4.3
b | 32×16 | 3.4
b | 32×8  | 3.2
b | 8×32  | 2.0
b | 16×32 | 1.6
b | 32×32 | 0.4
b | 64×16 | 0.4
b | 16×64 | 0.2
{{< /barcompare >}}
{{< /chartgrid >}}

On type, the reference concentrates: 55% of its area is plain `DCT_DCT`, because once the prediction is good the residual is small and a plain cosine handles it fine. Mine's more spread across ADST and the flip variants, doing transform work to cover for weaker prediction. Then there's the reference's `IDTX`, the identity transform, which is a fancy way of saying *skip the transform* and code the residual raw. On a block that's already flat, or has one hard edge, transforming just smears the energy back out, so skipping wins. I don't have `IDTX` at all, so 13% of the reference's area is using a tool I flat out don't own.

On size, the reference's transforms are smaller and more rectangular (8×4 and 4×8 lead) because it tiles transforms recursively inside a block, big transform on the flat part, small ones on the busy corner. I use one transform per coding block, so my sizes follow my coarser blocks: more 16×16, and a chunky 32×32 share on the flat wall the reference almost never uses. (A handful of rare sizes the inspector didn't label are dropped from both columns.)

## Five images, and it tracks content

The baruch image is the closest case in the set. Here's the same matched-quality comparison on the five test images where I get closest, read two ways: the size difference at a single matched point, and BD-rate, the average bitrate difference over the whole quality sweep, which is the number codec people actually quote.

{{< cmptable title="Per-image · AV2-hobby vs AV2-reference" note="Bytes and Δ size are at the ladder midpoint: AV2-reference at qp 135, AV2-hobby's qindex bisected to match, landing near 36 dB Y-PSNR. BD-rate is the average extra bitrate over the whole five-point sweep (roughly 25 to 47 dB); positive means AV2-hobby needs that much more rate for the same quality. baruch is measured on a newer build of AV2-hobby than the other four; on the older build it was +7.3% by size and +5.3% BD-rate." >}}
flowers_08 | 36.85 | 1,223,473 | 1,086,977 | 12.6 | 11.3
animals_00 | 36.18 | 1,143,067 | 1,019,803 | 12.1 | 11.4
windmills | 35.83 | 221,242 | 203,469 | 8.7 | 11.4
buildings_03 | 35.71 | 1,636,674 | 1,519,505 | 7.7 | 5.3
baruch | 35.98 | 224,522 | 220,477 | 1.8 | 2.8
{{< /cmptable >}}

By size at the midpoint the overhead runs 1.8% to 12.6%, averaging about 9%; BD-rate runs +2.8% to +11.4%, averaging about +8%, and doesn't rank quite the same. The stage figures above have a tab for each of these five, so you can flip any stage to another image. These are my five best; on the other five images I measured, the gap goes up to 20% by size and +14% BD-rate. `baruch` is the clear standout at +2.8% (the Doré engraving we just walked, where the near-vertical hatching plays to a predictor we both have and the graphic content suits the tools I do have), with `buildings_03` next at +5.3%. Either way it's a wide band, and it tracks content: the frames with the most fine photographic texture cost me the most, where the intra tools I'm missing would have paid off, and the flatter or more graphic ones the least. Same story as one superblock, at the scale of a test set.

## Where the 4 KB went

In the best case scenario, for Baruch image

{{< spectable title="Encoder scope" >}}
encoder | ~4,400 lines | ~97,000 lines
intra luma search | 13 modes, one pass | 61 mode+angle entries, × reference lines × DPCM, two-pass
partition shapes | keep / half / quad (+ 4:1, 8:1 leaves) | + uneven 3-way and 4-way
quantizer | RDOQ, per-coefficient | TCQ, trellis over coefficient states
transform per block | one | recursive tree, 7 split shapes
extra intra tools | CfL, angle-delta | + MRL, palette, filter-intra, DIP, FSC
models in the loop | none | ~10, pruning partition / mode / transform
{{< /spectable >}}

Roughly in order of how much they move the bytes on an image like this:

1. **Intra prediction.** The reference commits to a direction almost everywhere; I fall back to a flat average on about a third of the frame. On ruled hatching that's still the single biggest chunk, and the mode chart shows it.
2. **Partition breadth and depth.** The reference has more split shapes and searches deeper, so it chops finer and tracks the fine lines where I leave coarser blocks. It can afford that because of a few tricks: a two-pass search that prices every candidate cheaply and fully evaluates only the top few, reusing decisions for blocks it has already searched, and learned models that prune hopeless branches.
3. **The quantizer.** The reference uses trellis-coded quantization: the level it picks for one coefficient decides which of two quantizers the next one uses, so it runs a Viterbi search to choose the whole block's levels together. My RDOQ picks each level on its own. That's worth a few percent of the bytes, mostly on busy, low-QP blocks.
4. **Transform partitioning and IDTX.** The reference splits blocks into a tree of smaller transforms where I use one per block, and it can skip the transform entirely (IDTX) on about 13% of the frame, a tool I don't have.

## The Learnings...

- **The decoder contract is hard.** The encoding needs to be bit-exact or it just results in errors; there's no "almost decodes".
- **An encoder is a search and optimization problem.** Both encoders run the exact same rate-distortion objective with the same λ-from-quantizer shape. The gap, about +8% BD-rate on average, comes down to how many options the reference tries and how well it scores them.
- **Broad strokes are fine, but fine-tuned performance seems really hard** Getting 'close' took a few thousand lines, and on the toughest photographic images the gap is still into double digits. It requires intra tools, partition breadth, a two-pass search to afford the breadth, and learned pruning to keep it tractable, which probably will a lot of effort and most of the reason AV2 encodes are slow in the first place.
