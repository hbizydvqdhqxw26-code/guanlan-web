// Go `data.MinuteSparks` 的线上形状（批量分时，成分股小图用）。
// 以 boardContextWire 的定义为准（code / date / pre_close / points），这里只做转发，
// 避免同一绑定出现第二套形状。

export type {MinuteSparkWire, MinuteSparksWire} from './boardContextWire'
