/**
 * UI glyphs, each drawn on the pixel grid of the size it renders at so its edges land on whole pixels:
 * Heroicons by Tailwind Labs (MIT) at 16px (micro, 16px grid) and 20px (mini, 20px grid), Solar by 480 Design
 * (CC BY 4.0) at 24px and up. See THIRD_PARTY_NOTICES.md. Small arrows, chevrons, marks and other line glyphs come
 * from gridGlyphs.tsx instead: Heroicons draws them with 1.5px bars that never fill a whole pixel column. The names
 * keep Solar's, so a call site reads the same at any size; `size` (or `px` when CSS sets the size) picks the set.
 *
 * Every glyph is imported from its own file so the dev server and tests never load a whole set.
 */
// Every glyph is the solid (bold) Solar drawing: the app uses one soft, filled icon style. The *Linear export names
// are kept so call sites stay unchanged.
import { sized } from './sizedIcon';
import { ShieldCheckFilled, ShieldWarningFilled } from './shieldCheck';
import { SendPlaneFilled } from './actionGlyphs';
import {
  CheckCircleMini,
  ClockMini,
  CoinStackMini,
  ExclamationCircleMini,
  InformationCircleMini,
  LayersMini,
  XCircleMini,
} from './boldGlyphs';
import { AddIcon as SolarAddLinear } from '@solar-icons/react/bold/add';
import { AltArrowDownIcon as SolarAltArrowDownLinear } from '@solar-icons/react/bold/alt-arrow-down';
import { AltArrowRightIcon as SolarAltArrowRightLinear } from '@solar-icons/react/bold/alt-arrow-right';
import { ArrowDownIcon as SolarArrowDownLinear } from '@solar-icons/react/bold/arrow-down';
import { ArrowLeftIcon as SolarArrowLeftLinear } from '@solar-icons/react/bold/arrow-left';
import { ArrowRightIcon as SolarArrowRightLinear } from '@solar-icons/react/bold/arrow-right';
import { ArrowRightUpIcon as SolarArrowRightUpLinear } from '@solar-icons/react/bold/arrow-right-up';
import { ArrowUpIcon as SolarArrowUpLinear } from '@solar-icons/react/bold/arrow-up';
import { CheckCircleIcon as SolarCheckCircleLinear } from '@solar-icons/react/bold/check-circle';
import { CheckIcon as SolarCheckLinear } from '@solar-icons/react/bold/check';
import { CloseIcon as SolarCloseLinear } from '@solar-icons/react/bold/close';
import { CopyIcon as SolarCopyLinear } from '@solar-icons/react/bold/copy';
import { LightbulbIcon as SolarLightbulbBold } from '@solar-icons/react/bold/lightbulb';
import { HistoryIcon as SolarHistoryLinear } from '@solar-icons/react/bold/history';
import { LayersMinimalisticIcon as SolarLayersMinimalisticLinear } from '@solar-icons/react/bold/layers-minimalistic';
import { MagnifierIcon as SolarMagnifierLinear } from '@solar-icons/react/bold/magnifier';
import { RefreshIcon as SolarRefreshLinear } from '@solar-icons/react/bold/refresh';
import { SettingsIcon as SolarSettingsLinear } from '@solar-icons/react/bold/settings';
import { ShuffleIcon as SolarShuffleLinear } from '@solar-icons/react/bold/shuffle';
import { SquareArrowRightUpIcon as SolarSquareArrowRightUpLinear } from '@solar-icons/react/bold/square-arrow-right-up';
import { Tuning2Icon as SolarTuning2Linear } from '@solar-icons/react/bold/tuning-2';
import { ArrowRightUpIcon as SolarArrowRightUpBold } from '@solar-icons/react/bold/arrow-right-up';
import { BankIcon as SolarBankBold } from '@solar-icons/react/bold/bank';
import { ChatRoundDotsIcon as SolarChatRoundDotsBold } from '@solar-icons/react/bold/chat-round-dots';
import { CheckCircleIcon as SolarCheckCircleBold } from '@solar-icons/react/bold/check-circle';
import { ClockCircleIcon as SolarClockCircleBold } from '@solar-icons/react/bold/clock-circle';
import { CloseCircleIcon as SolarCloseCircleBold } from '@solar-icons/react/bold/close-circle';
import { CoinsIcon as SolarCoinsBold } from '@solar-icons/react/bold/coins';
import { ContrastIcon as SolarContrastBold } from '@solar-icons/react/bold/contrast';
import { DangerCircleIcon as SolarDangerCircleBold } from '@solar-icons/react/bold/danger-circle';
import { DownloadMinimalisticIcon as SolarDownloadMinimalisticBold } from '@solar-icons/react/bold/download-minimalistic';
import { FireIcon as SolarFireBold } from '@solar-icons/react/bold/fire';
import { GlobalIcon as SolarGlobalBold } from '@solar-icons/react/bold/global';
import { HandMoneyIcon as SolarHandMoneyBold } from '@solar-icons/react/bold/hand-money';
import { HistoryIcon as SolarHistoryBold } from '@solar-icons/react/bold/history';
import { HourglassIcon as SolarHourglassBold } from '@solar-icons/react/bold/hourglass';
import { InfoCircleIcon as SolarInfoCircleBold } from '@solar-icons/react/bold/info-circle';
import { LayersMinimalisticIcon as SolarLayersMinimalisticBold } from '@solar-icons/react/bold/layers-minimalistic';
import { MenuDotsIcon as SolarMenuDotsBold } from '@solar-icons/react/bold/menu-dots';
import { MoonIcon as SolarMoonBold } from '@solar-icons/react/bold/moon';
import { PieChart2Icon as SolarPieChart2Bold } from '@solar-icons/react/bold/pie-chart-2';
import { SunIcon as SolarSunBold } from '@solar-icons/react/bold/sun';
import { TransferHorizontalIcon as SolarTransferHorizontalBold } from '@solar-icons/react/bold/transfer-horizontal';
import { TrashBinMinimalisticIcon as SolarTrashBinMinimalisticBold } from '@solar-icons/react/bold/trash-bin-minimalistic';
import { UploadMinimalisticIcon as SolarUploadMinimalisticBold } from '@solar-icons/react/bold/upload-minimalistic';
import { UserCircleIcon as SolarUserCircleBold } from '@solar-icons/react/bold/user-circle';
import { WalletIcon as SolarWalletBold } from '@solar-icons/react/bold/wallet';
import BellMini from '@heroicons/react/20/solid/BellIcon';
import BellMicro from '@heroicons/react/16/solid/BellIcon';
import LightBulbMini from '@heroicons/react/20/solid/LightBulbIcon';
import LightBulbMicro from '@heroicons/react/16/solid/LightBulbIcon';
import LockClosedMini from '@heroicons/react/20/solid/LockClosedIcon';
import LockClosedMicro from '@heroicons/react/16/solid/LockClosedIcon';
import PowerMini from '@heroicons/react/20/solid/PowerIcon';
import PowerMicro from '@heroicons/react/16/solid/PowerIcon';
import ArrowPathMini from '@heroicons/react/20/solid/ArrowPathIcon';
import ArrowPathMicro from '@heroicons/react/16/solid/ArrowPathIcon';
import ArrowTopRightOnSquareMini from '@heroicons/react/20/solid/ArrowTopRightOnSquareIcon';
import ArrowTopRightOnSquareMicro from '@heroicons/react/16/solid/ArrowTopRightOnSquareIcon';
import BanknotesMini from '@heroicons/react/20/solid/BanknotesIcon';
import BanknotesMicro from '@heroicons/react/16/solid/BanknotesIcon';
import BuildingLibraryMini from '@heroicons/react/20/solid/BuildingLibraryIcon';
import BuildingLibraryMicro from '@heroicons/react/16/solid/BuildingLibraryIcon';
import ArrowTrendingUpMini from '@heroicons/react/20/solid/ArrowTrendingUpIcon';
import ChartPieMini from '@heroicons/react/20/solid/ChartPieIcon';
import ChartPieMicro from '@heroicons/react/16/solid/ChartPieIcon';
import ChatBubbleOvalLeftEllipsisMini from '@heroicons/react/20/solid/ChatBubbleOvalLeftEllipsisIcon';
import ChatBubbleOvalLeftEllipsisMicro from '@heroicons/react/16/solid/ChatBubbleOvalLeftEllipsisIcon';
import CheckCircleMicro from '@heroicons/react/16/solid/CheckCircleIcon';
import CircleStackMicro from '@heroicons/react/16/solid/CircleStackIcon';
import ClockMicro from '@heroicons/react/16/solid/ClockIcon';
import Cog6ToothMini from '@heroicons/react/20/solid/Cog6ToothIcon';
import Cog6ToothMicro from '@heroicons/react/16/solid/Cog6ToothIcon';
import ComputerDesktopMini from '@heroicons/react/20/solid/ComputerDesktopIcon';
import ComputerDesktopMicro from '@heroicons/react/16/solid/ComputerDesktopIcon';
import EllipsisHorizontalMini from '@heroicons/react/20/solid/EllipsisHorizontalIcon';
import EllipsisHorizontalMicro from '@heroicons/react/16/solid/EllipsisHorizontalIcon';
import ExclamationCircleMicro from '@heroicons/react/16/solid/ExclamationCircleIcon';
import FireMini from '@heroicons/react/20/solid/FireIcon';
import FireMicro from '@heroicons/react/16/solid/FireIcon';
import GlobeAltMini from '@heroicons/react/20/solid/GlobeAltIcon';
import GlobeAltMicro from '@heroicons/react/16/solid/GlobeAltIcon';
import InformationCircleMicro from '@heroicons/react/16/solid/InformationCircleIcon';
import MoonMini from '@heroicons/react/20/solid/MoonIcon';
import MoonMicro from '@heroicons/react/16/solid/MoonIcon';
import Square2StackMini from '@heroicons/react/20/solid/Square2StackIcon';
import Square2StackMicro from '@heroicons/react/16/solid/Square2StackIcon';
import Square3Stack3DMicro from '@heroicons/react/16/solid/Square3Stack3DIcon';
import SunMini from '@heroicons/react/20/solid/SunIcon';
import SunMicro from '@heroicons/react/16/solid/SunIcon';
import TrashMini from '@heroicons/react/20/solid/TrashIcon';
import TrashMicro from '@heroicons/react/16/solid/TrashIcon';
import WalletMini from '@heroicons/react/20/solid/WalletIcon';
import UserCircleMini from '@heroicons/react/20/solid/UserCircleIcon';
import UserCircleMicro from '@heroicons/react/16/solid/UserCircleIcon';
import WalletMicro from '@heroicons/react/16/solid/WalletIcon';
import XCircleMicro from '@heroicons/react/16/solid/XCircleIcon';

import {
  AdjustmentsHorizontalMini,
  AdjustmentsHorizontalMicro,
  PlusMini,
  PlusMicro,
  ChevronDownMini,
  ChevronDownMicro,
  ChevronRightMini,
  ChevronRightMicro,
  ArrowLeftMini,
  ArrowLeftMicro,
  ArrowRightMini,
  ArrowRightMicro,
  ArrowUpMini,
  ArrowUpMicro,
  ArrowDownMini,
  ArrowDownMicro,
  ArrowUpRightMini,
  ArrowUpRightMicro,
  ArrowsRightLeftMini,
  ArrowsRightLeftMicro,
  ArrowDownTrayMini,
  ArrowDownTrayMicro,
  ArrowUpTrayMini,
  ArrowUpTrayMicro,
  ShuffleMini,
  ShuffleMicro,
  MagnifyingGlassMini,
  MagnifyingGlassMicro,
  XMarkMini,
  XMarkMicro,
  CheckMini,
  CheckMicro,
} from './gridGlyphs';

export type { Icon, IconProps } from './sizedIcon';

export const AddLinear = sized(SolarAddLinear, PlusMini, PlusMicro);
export const AltArrowDownLinear = sized(SolarAltArrowDownLinear, ChevronDownMini, ChevronDownMicro);
export const AltArrowRightLinear = sized(
  SolarAltArrowRightLinear,
  ChevronRightMini,
  ChevronRightMicro,
);
export const ArrowDownLinear = sized(SolarArrowDownLinear, ArrowDownMini, ArrowDownMicro);
export const ArrowLeftLinear = sized(SolarArrowLeftLinear, ArrowLeftMini, ArrowLeftMicro);
export const ArrowRightLinear = sized(SolarArrowRightLinear, ArrowRightMini, ArrowRightMicro);
export const ArrowRightUpLinear = sized(
  SolarArrowRightUpLinear,
  ArrowUpRightMini,
  ArrowUpRightMicro,
);
export const ArrowUpLinear = sized(SolarArrowUpLinear, ArrowUpMini, ArrowUpMicro);
export const CheckCircleLinear = sized(SolarCheckCircleLinear, CheckCircleMini, CheckCircleMicro);
export const CheckLinear = sized(SolarCheckLinear, CheckMini, CheckMicro);
export const CloseLinear = sized(SolarCloseLinear, XMarkMini, XMarkMicro);
export const CopyLinear = sized(SolarCopyLinear, Square2StackMini, Square2StackMicro);
export const HistoryLinear = sized(SolarHistoryLinear, ClockMini, ClockMicro);
export const LayersMinimalisticLinear = sized(
  SolarLayersMinimalisticLinear,
  LayersMini,
  Square3Stack3DMicro,
);
export const MagnifierLinear = sized(
  SolarMagnifierLinear,
  MagnifyingGlassMini,
  MagnifyingGlassMicro,
);
export const Bell = sized(BellMini, BellMini, BellMicro);
export const LockClosed = sized(LockClosedMini, LockClosedMini, LockClosedMicro);
export const Power = sized(PowerMini, PowerMini, PowerMicro);
export const RefreshLinear = sized(SolarRefreshLinear, ArrowPathMini, ArrowPathMicro);
export const SettingsLinear = sized(SolarSettingsLinear, Cog6ToothMini, Cog6ToothMicro);
export const ShuffleLinear = sized(SolarShuffleLinear, ShuffleMini, ShuffleMicro);
export const SquareArrowRightUpLinear = sized(
  SolarSquareArrowRightUpLinear,
  ArrowTopRightOnSquareMini,
  ArrowTopRightOnSquareMicro,
);
export const Tuning2Linear = sized(
  SolarTuning2Linear,
  AdjustmentsHorizontalMini,
  AdjustmentsHorizontalMicro,
);
export const ArrowRightUpBold = sized(SolarArrowRightUpBold, ArrowUpRightMini, ArrowUpRightMicro);
export const BankBold = sized(SolarBankBold, BuildingLibraryMini, BuildingLibraryMicro);
export const ChatRoundDotsBold = sized(
  SolarChatRoundDotsBold,
  ChatBubbleOvalLeftEllipsisMini,
  ChatBubbleOvalLeftEllipsisMicro,
);
export const LightbulbBold = sized(SolarLightbulbBold, LightBulbMini, LightBulbMicro);
export const CheckCircleBold = sized(SolarCheckCircleBold, CheckCircleMini, CheckCircleMicro);
export const ClockCircleBold = sized(SolarClockCircleBold, ClockMini, ClockMicro);
export const CloseCircleBold = sized(SolarCloseCircleBold, XCircleMini, XCircleMicro);
export const CoinsBold = sized(SolarCoinsBold, CoinStackMini, CircleStackMicro);
export const ContrastBold = sized(SolarContrastBold, ComputerDesktopMini, ComputerDesktopMicro);
export const DangerCircleBold = sized(
  SolarDangerCircleBold,
  ExclamationCircleMini,
  ExclamationCircleMicro,
);
export const DownloadMinimalisticBold = sized(
  SolarDownloadMinimalisticBold,
  ArrowDownTrayMini,
  ArrowDownTrayMicro,
);
export const FireBold = sized(SolarFireBold, FireMini, FireMicro);
export const GlobalBold = sized(SolarGlobalBold, GlobeAltMini, GlobeAltMicro);
export const HandMoneyBold = sized(SolarHandMoneyBold, BanknotesMini, BanknotesMicro);
export const HistoryBold = sized(SolarHistoryBold, ClockMini, ClockMicro);
export const HourglassBold = sized(SolarHourglassBold, ClockMini, ClockMicro);
export const InfoCircleBold = sized(
  SolarInfoCircleBold,
  InformationCircleMini,
  InformationCircleMicro,
);
export const LayersMinimalisticBold = sized(
  SolarLayersMinimalisticBold,
  LayersMini,
  Square3Stack3DMicro,
);
export const MenuDotsBold = sized(
  SolarMenuDotsBold,
  EllipsisHorizontalMini,
  EllipsisHorizontalMicro,
);
export const MoonBold = sized(SolarMoonBold, MoonMini, MoonMicro);
/** Drawn at 20px only, beside the token picker's heading. */
export const TrendUp = ArrowTrendingUpMini;
export const PieChart2Bold = sized(SolarPieChart2Bold, ChartPieMini, ChartPieMicro);
// The privacy shield is drawn in-house (solid shield, white check) so it reads the same at every size and tone.
export const ShieldCheckBold = ShieldCheckFilled;
export const ShieldWarningBold = ShieldWarningFilled;
export const SunBold = sized(SolarSunBold, SunMini, SunMicro);
export const TransferHorizontalBold = sized(
  SolarTransferHorizontalBold,
  ArrowsRightLeftMini,
  ArrowsRightLeftMicro,
);
export const TrashBinMinimalisticBold = sized(SolarTrashBinMinimalisticBold, TrashMini, TrashMicro);
export const UploadMinimalisticBold = sized(
  SolarUploadMinimalisticBold,
  ArrowUpTrayMini,
  ArrowUpTrayMicro,
);
export const UserCircleBold = sized(SolarUserCircleBold, UserCircleMini, UserCircleMicro);
export const WalletBold = sized(SolarWalletBold, WalletMini, WalletMicro);

export const SendPlaneBold = SendPlaneFilled;
