# ADR-0047: macOS のカメラ名は OpenCV と同じく uniqueID 順に並べる

- ステータス: 承認済み
- 記録日: 2026-11-30
- 関連: [ADR-0005](0005-camera-selection.md), [ADR-0035](0035-camera-auto-reconnect.md), [ADR-0043](0043-startup-selection-screen.md)

## 文脈

起動画面で「MacBook Airのカメラ (index 0)」を選ぶと、見分け用の1枚には外付けの
InnoMaker の映像が出ていた。名前と index の対応が入れ替わっていた。

[ADR-0005](0005-camera-selection.md) は「OpenCV の `CAP_AVFOUNDATION` の index は
`AVCaptureDevice` のデバイス順に対応する」として、`devicesWithMediaType_(Video)` の
列挙順をそのまま index に当てていた。しかし OpenCV 4.13.0 の
`cap_avfoundation_mac.mm` (`startCaptureDevice`) は次の手順で index を振る。

1. `devicesWithMediaType:AVMediaTypeVideo` と `AVMediaTypeMuxed` を連結する
2. `uniqueID` の文字列比較で並べ替える
3. `devices[cameraNum]` を開く

実機 (MacBook Air + InnoMaker U20CAM-1080P-S1, macOS) の値は次のとおり。

| AVFoundation の列挙順 | uniqueID | OpenCV の index |
|---|---|---|
| MacBook Airのカメラ | `6C707041-05AC-0010-000C-000000000001` | 1 |
| Innomaker-U20CAM-1080p-S1 | `0x11400000c456366` | 0 |

列挙順は内蔵が先だが、uniqueID の比較では `"0x..."` が `"6C..."` より小さいので
外付けが index 0 になる。ADR-0005 が記録した「並び順が環境によって逆になる」という
観察も、列挙順と uniqueID 順のずれで説明できる。

影響は起動画面の表示だけでは済まない。既定の `CAM_NAME=Innomaker` による自動選択と、
再接続時の名前での追従 ([ADR-0035](0035-camera-auto-reconnect.md)) も、逆の
カメラを開いていた。

## 決定

`devices._avfoundation_names()` は OpenCV と同じ手順で名前を並べる。Video と Muxed を
連結し、uniqueID の文字列順に並べ替える。

## 理由

- **OpenCV の手順をそのままなぞる**: index を決めるのは OpenCV なので、名前側を
  それに合わせるのが唯一確実な対応づけになる。`AVCaptureDeviceDiscoverySession` で
  取り直す案は採らない。OpenCV が使っていない API で並べても一致は保証されない。
  実機ではデスクビューカメラが余分に出ることも確認した。
- **Muxed も含める**: 通常のカメラでは空だが、OpenCV が数に入れる以上、含めないと
  Muxed デバイスがあるときに index がずれる。
- **Python の文字列順で足りる**: `NSString compare:` を引数なしで呼ぶと、UTF-16 の
  単位で逐字比較する。uniqueID は ASCII なので、Python の `str` の大小と一致する。

## 結果

- 起動画面の名前、見分け用の1枚、実際に開くカメラの三つが一致する。
- 既定の `CAM_NAME=Innomaker` が、再び外付けを選ぶようになる。
- OpenCV が並べ方を変えると、またずれる。OpenCV を上げるときは
  `cap_avfoundation_mac.mm` の `startCaptureDevice` を確認する。起動画面の名前と
  1枚が食い違っていれば、まずここを疑う。
- ADR-0005 の理由に書いた「デバイス順に対応する」は、この ADR で訂正する。
  名前を AVFoundation から取るという決定自体は変えない。
