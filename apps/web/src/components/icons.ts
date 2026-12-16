/**
 * Every UI glyph in the app comes from Solar by 480 Design (CC BY 4.0, see THIRD_PARTY_NOTICES.md), drawn on a 24px
 * grid. Render them at 16, 20 or 24px (32 or 48 for large art) so their edges land on whole pixels.
 *
 * Linear is for thin controls (close, chevrons, arrows, search); Bold is for icons that carry meaning, drawn bare in
 * their hue. Each glyph is imported from its own file so the dev server and tests never load the whole set.
 */
export type { Icon } from '@solar-icons/react/lib/types';

export { AddIcon as AddLinear } from '@solar-icons/react/linear/add';
export { AltArrowDownIcon as AltArrowDownLinear } from '@solar-icons/react/linear/alt-arrow-down';
export { AltArrowRightIcon as AltArrowRightLinear } from '@solar-icons/react/linear/alt-arrow-right';
export { ArrowDownIcon as ArrowDownLinear } from '@solar-icons/react/linear/arrow-down';
export { ArrowLeftIcon as ArrowLeftLinear } from '@solar-icons/react/linear/arrow-left';
export { ArrowRightIcon as ArrowRightLinear } from '@solar-icons/react/linear/arrow-right';
export { ArrowRightUpIcon as ArrowRightUpLinear } from '@solar-icons/react/linear/arrow-right-up';
export { ArrowUpIcon as ArrowUpLinear } from '@solar-icons/react/linear/arrow-up';
export { CheckCircleIcon as CheckCircleLinear } from '@solar-icons/react/linear/check-circle';
export { CheckIcon as CheckLinear } from '@solar-icons/react/linear/check';
export { CloseIcon as CloseLinear } from '@solar-icons/react/linear/close';
export { CopyIcon as CopyLinear } from '@solar-icons/react/linear/copy';
export { HamburgerMenuIcon as HamburgerMenuLinear } from '@solar-icons/react/linear/hamburger-menu';
export { HistoryIcon as HistoryLinear } from '@solar-icons/react/linear/history';
export { LayersMinimalisticIcon as LayersMinimalisticLinear } from '@solar-icons/react/linear/layers-minimalistic';
export { MagnifierIcon as MagnifierLinear } from '@solar-icons/react/linear/magnifier';
export { RefreshIcon as RefreshLinear } from '@solar-icons/react/linear/refresh';
export { SettingsIcon as SettingsLinear } from '@solar-icons/react/linear/settings';
export { ShuffleIcon as ShuffleLinear } from '@solar-icons/react/linear/shuffle';
export { SquareArrowRightUpIcon as SquareArrowRightUpLinear } from '@solar-icons/react/linear/square-arrow-right-up';
export { TransferVerticalIcon as TransferVerticalLinear } from '@solar-icons/react/linear/transfer-vertical';
export { Tuning2Icon as Tuning2Linear } from '@solar-icons/react/linear/tuning-2';

export { AddSquareIcon as AddSquareBold } from '@solar-icons/react/bold/add-square';
export { ArrowRightUpIcon as ArrowRightUpBold } from '@solar-icons/react/bold/arrow-right-up';
export { BankIcon as BankBold } from '@solar-icons/react/bold/bank';
export { BillListIcon as BillListBold } from '@solar-icons/react/bold/bill-list';
export { BoltIcon as BoltBold } from '@solar-icons/react/bold/bolt';
export { BookIcon as BookBold } from '@solar-icons/react/bold/book';
export { ChatRoundDotsIcon as ChatRoundDotsBold } from '@solar-icons/react/bold/chat-round-dots';
export { CheckCircleIcon as CheckCircleBold } from '@solar-icons/react/bold/check-circle';
export { ClockCircleIcon as ClockCircleBold } from '@solar-icons/react/bold/clock-circle';
export { CloseCircleIcon as CloseCircleBold } from '@solar-icons/react/bold/close-circle';
export { CodeIcon as CodeBold } from '@solar-icons/react/bold/code';
export { CoinsIcon as CoinsBold } from '@solar-icons/react/bold/coins';
export { ContrastIcon as ContrastBold } from '@solar-icons/react/bold/contrast';
export { DangerCircleIcon as DangerCircleBold } from '@solar-icons/react/bold/danger-circle';
export { DocumentTextIcon as DocumentTextBold } from '@solar-icons/react/bold/document-text';
export { DownloadMinimalisticIcon as DownloadMinimalisticBold } from '@solar-icons/react/bold/download-minimalistic';
export { FireIcon as FireBold } from '@solar-icons/react/bold/fire';
export { GasStationIcon as GasStationBold } from '@solar-icons/react/bold/gas-station';
export { GlobalIcon as GlobalBold } from '@solar-icons/react/bold/global';
export { GraphDownIcon as GraphDownBold } from '@solar-icons/react/bold/graph-down';
export { GraphUpIcon as GraphUpBold } from '@solar-icons/react/bold/graph-up';
export { HandMoneyIcon as HandMoneyBold } from '@solar-icons/react/bold/hand-money';
export { HistoryIcon as HistoryBold } from '@solar-icons/react/bold/history';
export { HourglassIcon as HourglassBold } from '@solar-icons/react/bold/hourglass';
export { InfoCircleIcon as InfoCircleBold } from '@solar-icons/react/bold/info-circle';
export { LayersMinimalisticIcon as LayersMinimalisticBold } from '@solar-icons/react/bold/layers-minimalistic';
export { LockKeyholeMinimalisticIcon as LockKeyholeMinimalisticBold } from '@solar-icons/react/bold/lock-keyhole-minimalistic';
export { MenuDotsIcon as MenuDotsBold } from '@solar-icons/react/bold/menu-dots';
export { MoonIcon as MoonBold } from '@solar-icons/react/bold/moon';
export { PieChart2Icon as PieChart2Bold } from '@solar-icons/react/bold/pie-chart-2';
export { RepeatIcon as RepeatBold } from '@solar-icons/react/bold/repeat';
export { RoutingIcon as RoutingBold } from '@solar-icons/react/bold/routing';
export { SettingsIcon as SettingsBold } from '@solar-icons/react/bold/settings';
export { ShareIcon as ShareBold } from '@solar-icons/react/bold/share';
export { ShieldCheckIcon as ShieldCheckBold } from '@solar-icons/react/bold/shield-check';
export { ShieldWarningIcon as ShieldWarningBold } from '@solar-icons/react/bold/shield-warning';
export { SmartphoneIcon as SmartphoneBold } from '@solar-icons/react/bold/smartphone';
export { SunIcon as SunBold } from '@solar-icons/react/bold/sun';
export { TargetIcon as TargetBold } from '@solar-icons/react/bold/target';
export { TransferHorizontalIcon as TransferHorizontalBold } from '@solar-icons/react/bold/transfer-horizontal';
export { TrashBinMinimalisticIcon as TrashBinMinimalisticBold } from '@solar-icons/react/bold/trash-bin-minimalistic';
export { UploadMinimalisticIcon as UploadMinimalisticBold } from '@solar-icons/react/bold/upload-minimalistic';
export { UsersGroupRoundedIcon as UsersGroupRoundedBold } from '@solar-icons/react/bold/users-group-rounded';
export { WalletIcon as WalletBold } from '@solar-icons/react/bold/wallet';
export { WalletMoneyIcon as WalletMoneyBold } from '@solar-icons/react/bold/wallet-money';
