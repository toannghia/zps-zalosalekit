# Hướng dẫn sử dụng ZPS SaleKit – Chat Zalo cho cả đội

*Phiên bản 3.0 · Áp dụng cho Quản trị hệ thống, quản trị viên đơn vị (chủ shop) và nhân viên*

> Ảnh minh hoạ trong tài liệu dùng dữ liệu mẫu. Tên khách hàng và số điện thoại là hư cấu.
>
> 🎬 Xem nhanh video giới thiệu: [gioi-thieu-zps-salekit.mp4](../video/gioi-thieu-zps-salekit.mp4) · 📄 Tài liệu giới thiệu giải pháp: [gioi-thieu](../gioi-thieu/README.md)

---

## Mục lục

1. [ZPS SaleKit là gì?](#1-zps-salekit-là-gì)
2. [Các khái niệm cần biết](#2-các-khái-niệm-cần-biết)
3. [Đăng nhập](#3-đăng-nhập)
   - 3.1 [Tài khoản quản trị viên](#31-tài-khoản-quản-trị-viên)
   - 3.2 [Quản trị hệ thống: quản lý đơn vị](#32-quản-trị-hệ-thống-quản-lý-đơn-vị)
   - 3.3 [Tài khoản của tôi](#33-tài-khoản-của-tôi)
4. [Dành cho quản trị viên](#4-dành-cho-quản-trị-viên)
   - 4.1 [Liên kết số Zalo](#41-liên-kết-số-zalo)
   - 4.2 [Thêm nhân viên](#42-thêm-nhân-viên)
   - 4.3 [Phân quyền](#43-phân-quyền)
   - 4.4 [Từ khoá cấm](#44-từ-khoá-cấm)
   - 4.5 [Chuyển khách, chuyển cơ sở và khi nhân viên nghỉ việc](#45-chuyển-khách-chuyển-cơ-sở-và-khi-nhân-viên-nghỉ-việc)
   - 4.6 [Chăm sóc khách tự động](#46-chăm-sóc-khách-tự-động)
   - 4.7 [Dịch vụ, lần mua và chu kỳ nhắc](#47-dịch-vụ-lần-mua-và-chu-kỳ-nhắc)
   - 4.8 [Cài đặt an toàn khi gửi tự động](#48-cài-đặt-an-toàn-khi-gửi-tự-động)
   - 4.9 [Giới thiệu bạn bè và kết nối máy bán hàng (POS)](#49-giới-thiệu-bạn-bè-và-kết-nối-máy-bán-hàng-pos)
   - 4.10 [Quản lý mã ưu đãi](#410-quản-lý-mã-ưu-đãi)
   - 4.11 [Quản lý nhóm Zalo](#411-quản-lý-nhóm-zalo)
   - 4.12 [Thông tin đơn vị](#412-thông-tin-đơn-vị)
   - 4.13 [Trợ lý AI tự trả lời khách](#413-trợ-lý-ai-tự-trả-lời-khách)
5. [Dành cho nhân viên](#5-dành-cho-nhân-viên)
   - 5.1 [Màn hình tin nhắn](#51-màn-hình-tin-nhắn)
   - 5.2 [Trả lời khách](#52-trả-lời-khách)
   - 5.3 [Nhận khách và giao khách](#53-nhận-khách-và-giao-khách)
     - [Giao cho AI trả lời](#giao-cho-ai-trả-lời)
   - 5.4 [Ghi chú và biệt danh khách hàng](#54-ghi-chú-và-biệt-danh-khách-hàng)
   - 5.5 [Chăm sóc khách ngay trong khung chat](#55-chăm-sóc-khách-ngay-trong-khung-chat)
   - 5.6 [Xác nhận mã ưu đãi tại quầy](#56-xác-nhận-mã-ưu-đãi-tại-quầy)
   - 5.7 [Làm việc với nhóm Zalo](#57-làm-việc-với-nhóm-zalo)
   - 5.8 [Danh bạ](#58-danh-bạ)
6. [Quy trình mẫu](#6-quy-trình-mẫu)
7. [Câu hỏi thường gặp và xử lý sự cố](#7-câu-hỏi-thường-gặp-và-xử-lý-sự-cố)
8. [Lưu ý an toàn](#8-lưu-ý-an-toàn)

---

## 1. ZPS SaleKit là gì?

ZPS SaleKit giúp **cả đội cùng chăm sóc khách hàng qua các số Zalo cá nhân của shop**, mà không phải chuyền tay điện thoại hay đưa mật khẩu Zalo cho nhân viên.

- Chủ shop **liên kết số Zalo một lần** bằng cách quét mã QR.
- Mỗi nhân viên đăng nhập bằng **tài khoản riêng** và chỉ thấy **những khách được giao** cho mình.
- Mọi tin nhắn gửi đi đều **ghi rõ nhân viên nào đã gửi**.
- Có thể **che số điện thoại** của khách, **chặn tin chứa từ khoá cấm** và **bàn giao khách** khi nhân viên nghỉ việc.
- **Tự động chăm sóc khách cũ**: chúc mừng sinh nhật, hỏi thăm sau khi mua, nhắc quay lại theo chu kỳ dịch vụ, kèm **mã ưu đãi riêng** cho từng khách. Tin được gửi giãn nhịp an toàn, qua chính số Zalo đang chăm khách.
- **Mã ưu đãi và giới thiệu bạn bè**: thu ngân xác nhận mã ngay tại quầy, quản lý xem báo cáo hiệu quả. Có thể kết nối với phần mềm bán hàng (POS).
- **Quản lý nhóm Zalo**: xem thành viên, duyệt người vào nhóm, gửi tin hay bình chọn vào nhiều nhóm cùng lúc.

## 2. Các khái niệm cần biết

| Khái niệm | Ý nghĩa |
|---|---|
| **Đơn vị** | Một cửa hàng hoặc chuỗi cửa hàng dùng hệ thống. Một đơn vị có nhiều chi nhánh, **mỗi chi nhánh là một số Zalo**. Dữ liệu của mỗi đơn vị (nhân viên, số Zalo, khách, tin nhắn, kịch bản, mã ưu đãi…) **tách biệt hoàn toàn** với đơn vị khác. |
| **Mã đơn vị** | Mã ngắn của đơn vị, VD `spa-hoa-mai`. Thường **không cần nhập** khi đăng nhập; chỉ dùng trong trường hợp hiếm ở mục 3. |
| **Quản trị hệ thống** | Người vận hành hệ thống (đơn vị cung cấp dịch vụ). Tạo, sửa, khoá đơn vị và tạo quản trị viên đầu tiên cho mỗi đơn vị. **Không** xem khách hay tin nhắn của đơn vị nào. |
| **Quản trị viên** | Chủ shop hoặc quản lý **của một đơn vị**. Thấy và làm được mọi thứ trong đơn vị mình: liên kết Zalo, tạo nhân viên, phân quyền. |
| **Nhân viên** | Người trực chat (sale, kỹ thuật viên, lễ tân…). Chỉ thấy những gì được cấp quyền. |
| **Phòng ban** | Nhóm nhân viên do quản trị viên đơn vị **tự đặt**, VD Lễ tân, Kỹ thuật viên, Thu ngân, Sale chi nhánh 1. Mỗi phòng ban có quyền theo từng số Zalo; người trong phòng ban được hưởng các quyền đó. Một người có thể thuộc nhiều phòng ban. |
| **Số Zalo** | Một tài khoản Zalo cá nhân của shop đã liên kết vào hệ thống. |
| **Người phụ trách** | Nhân viên được giao chăm sóc một khách. Một khách có thể có nhiều người phụ trách, ví dụ cả sale và kỹ thuật viên. |
| **Khách chưa phân công** | Khách chưa có ai phụ trách, thường là khách mới nhắn tới. |
| **Một khách, nhiều số Zalo** | Nếu cùng một số điện thoại nhắn tới nhiều số Zalo của shop, hệ thống coi đó là **một khách**: lần mua, ngày sinh, mã ưu đãi dùng chung; tin tự động chỉ gửi một lần. |
| **Kịch bản chăm sóc** | Quy tắc tự nhắn cho một nhóm khách, ví dụ "Chúc mừng sinh nhật" hay "Nhắc quay lại theo chu kỳ". |
| **Mã ưu đãi** | Mã dạng `ZPS-XXXXXX`, gắn với **một khách**, có hạn dùng và điều kiện hoá đơn tối thiểu. |

**Ai thấy khách nào?**

- Không ai thấy dữ liệu của **đơn vị khác**, kể cả Quản trị hệ thống.
- Quản trị viên thấy **tất cả** khách của đơn vị mình.
- Nhân viên chỉ thấy khách trên **số Zalo được cấp**, và trong số đó:
  - luôn thấy khách **mình phụ trách**;
  - thấy thêm **khách chưa phân công** nếu được bật quyền "Thấy khách chưa phân công";
  - **không** thấy khách mà người khác đang phụ trách.

## 3. Đăng nhập

Mở địa chỉ hệ thống do quản trị viên cung cấp, nhập **tên đăng nhập** và **mật khẩu** rồi bấm **Đăng nhập**. Hệ thống tự đưa bạn vào đúng cửa hàng (đơn vị) của tài khoản.

![Màn hình đăng nhập](images/01-dang-nhap.png)

- Hai cửa hàng khác nhau có thể có nhân viên **trùng tên đăng nhập**; hệ thống phân biệt bằng mật khẩu.
- Chỉ khi hai cửa hàng trùng **cả tên đăng nhập lẫn mật khẩu**, màn hình đăng nhập mới hiện thêm ô **Mã đơn vị** (VD `spa-hoa-mai`, hỏi quản trị viên cửa hàng). Nên đổi sang mật khẩu riêng để lần sau không phải nhập mã.
- Link dạng `https://…/?don-vi=spa-hoa-mai` mở sẵn ô mã đơn vị đã điền mã.
- Đơn vị đang bị khoá thì không đăng nhập được: liên hệ Quản trị hệ thống.

> Nhập sai mật khẩu quá 10 lần thì tài khoản bị tạm chặn đăng nhập 15 phút.

### 3.1 Tài khoản quản trị viên

Hệ thống **không có tài khoản hay mật khẩu mặc định**. Có hai cấp quản trị:

| Vai trò | Ai tạo | Cách tạo |
|---|---|---|
| **Quản trị hệ thống** | Người cài đặt, ngay sau khi cài | Lệnh trên máy chủ: `docker compose exec app node server/src/cli/createAdmin.ts root "Quản trị hệ thống"` (Docker) hoặc `pnpm create-admin root "Quản trị hệ thống"` (chạy trực tiếp) |
| **Quản trị viên đơn vị** (chủ shop) | Quản trị hệ thống | Trang **Đơn vị → + Tạo đơn vị** (kèm quản trị viên đầu tiên) hoặc **Chi tiết & quản trị viên → + Thêm quản trị viên** (mục 3.2) |

- `root` là **tên đăng nhập** (có thể đặt tên khác), `"Quản trị hệ thống"` là tên hiển thị.
- **Mật khẩu** được hỏi khi chạy lệnh (ít nhất 8 ký tự). Mật khẩu không ghi trong lệnh, tài liệu hay mã nguồn; giao lại cho người dùng qua kênh riêng.
- Đăng nhập lần đầu xong, nên **đổi mật khẩu**: bấm **ảnh đại diện** ở góc dưới thanh bên trái để mở **Tài khoản của tôi** (mục 3.3) rồi dùng phần **Đổi mật khẩu**.

| Việc cần làm | Cách làm |
|---|---|
| Thêm một quản trị viên nữa cho đơn vị (VD quản lý chi nhánh) | Quản trị viên đơn vị: **Nhân viên & phân quyền → + Thêm nhân viên**, mục **Vai trò** chọn **Quản trị viên (toàn quyền)**. Hoặc Quản trị hệ thống thêm ở trang **Đơn vị** |
| Quản trị viên đơn vị **quên mật khẩu** | Nhờ một quản trị viên khác của đơn vị bấm **Đổi mật khẩu**. Nếu không còn ai: Quản trị hệ thống vào **Đơn vị → Chi tiết & quản trị viên → Đặt lại mật khẩu** |
| Quản trị hệ thống **quên mật khẩu** | Người cài đặt chạy lại **đúng lệnh tạo ở trên với cùng tên đăng nhập**: hệ thống đặt mật khẩu mới, mở khoá tài khoản nếu đang bị khoá, và đăng xuất mọi phiên cũ |
| Nghi lộ mật khẩu | Đổi mật khẩu ngay; mọi phiên đăng nhập cũ của tài khoản đó hết hiệu lực |

> Quản trị viên đơn vị thấy toàn bộ khách và tin nhắn của mọi số Zalo trong đơn vị. Chỉ cấp vai trò này cho chủ shop hoặc người quản lý tin cậy; nhân viên thường dùng vai trò **Nhân viên** kèm phân quyền (mục 4.3).

Thanh bên trái gồm:

- Ngay dưới logo: **tên đơn vị** bạn đang làm việc (khi menu thu gọn là huy hiệu chữ viết tắt, rê chuột để xem tên). Tài khoản Quản trị hệ thống hiện **Quản trị hệ thống**.
- **Tin nhắn**, **Danh bạ** và **Mã ưu đãi**: tất cả mọi người đều thấy.
- **Số Zalo**, **Nhân viên & phân quyền**, **Từ khoá cấm**, **Chăm sóc tự động**: chỉ quản trị viên thấy. Phần quản lý nhóm Zalo mở từ **Danh bạ → Quản lý nhóm & gửi hàng loạt**.
- **Phản hồi khách** và chuông **Nhắc nhở** nhắc khách chờ trả lời: xem [phan-hoi-khach.md](../phan-hoi-khach.md).
- **Ảnh đại diện** ở góc dưới: bấm vào để mở **Tài khoản của tôi** (xem thông tin, đổi mật khẩu, **Đăng xuất** ở cuối trang).
- Bấm **logo ZPS** ở đầu menu để **mở rộng menu** (hiện tên từng mục) hoặc thu gọn lại; khi đang mở rộng cũng có nút **thu gọn** ở góc phải, cạnh chữ *ZPS SaleKit*. Khi thu gọn, rê chuột vào biểu tượng sẽ hiện tên chức năng. Lựa chọn được nhớ cho lần sau.

**Trên điện thoại** SaleKit tự chuyển sang bố cục giống Zalo:

- **Thanh tab dưới cùng**: **Tin nhắn** (số đỏ = số hội thoại có tin chưa đọc), **Danh bạ**, **Ưu đãi**, **Quản lý** (chỉ quản trị viên: Số Zalo, Nhân viên, Từ khoá cấm, Chăm sóc tự động, Phản hồi khách) và **Cá nhân** (tài khoản của tôi, đăng xuất).
- **Thanh trên cùng**: tên trang, chuông **Nhắc nhở** và nút đổi giao diện sáng/tối.
- **Tin nhắn**: danh sách hội thoại chiếm cả màn hình; chạm vào khách để mở hội thoại toàn màn hình. Quay lại danh sách bằng mũi tên **‹** góc trái hoặc nút *quay lại* của điện thoại. Biểu tượng khung bên phải mở **Thông tin hội thoại** (ghi chú, biệt danh, chăm sóc, mã ưu đãi).
- Các bảng (nhân viên, mã ưu đãi…) hiện thành từng thẻ xếp dọc, dễ đọc trên màn hình nhỏ.
- **Thêm vào màn hình chính** (Safari: nút *Chia sẻ → Thêm vào MH chính*; Chrome: *⋮ → Thêm vào màn hình chính*) để mở SaleKit như một ứng dụng, toàn màn hình. Trên iPhone, phải thêm vào màn hình chính thì mới nhận được **thông báo tin nhắn mới** khi không mở SaleKit.

### 3.2 Quản trị hệ thống: quản lý đơn vị

Tài khoản Quản trị hệ thống chỉ có một trang: **🏢 Đơn vị**. Danh sách cho biết mã đăng nhập, số quản trị viên, số người dùng, số Zalo đang kết nối và trạng thái của từng đơn vị.

| Việc cần làm | Cách làm |
|---|---|
| Thêm cửa hàng mới | **+ Tạo đơn vị**: nhập **tên đơn vị**, **mã đơn vị** (tự gợi ý từ tên; chữ thường không dấu, số, gạch ngang), ghi chú, và **quản trị viên đầu tiên** (tên hiển thị, tên đăng nhập, mật khẩu ban đầu). Giao cho chủ shop mã đơn vị, tên đăng nhập và mật khẩu qua kênh riêng |
| Gửi link đăng nhập điền sẵn mã | **Chi tiết & quản trị viên → Chép link** (dạng `https://…/?don-vi=<mã>`) |
| Đổi tên, mã, ghi chú | **Chi tiết & quản trị viên**, sửa rồi **Lưu thay đổi**. Đổi mã thì mọi người của đơn vị phải nhập mã mới khi đăng nhập |
| Thêm quản trị viên / đặt lại mật khẩu / khoá quản trị viên | **Chi tiết & quản trị viên**, mục **Quản trị viên của đơn vị** |
| Chuyển một số Zalo sang đơn vị khác (liên kết nhầm, chi nhánh đổi chủ) | **Chi tiết & quản trị viên**, mục **Số Zalo của đơn vị** → **Chuyển sang đơn vị khác**, chọn đơn vị nhận, đánh dấu xác nhận rồi bấm **Chuyển số Zalo**. Khách và toàn bộ lịch sử tin nhắn, lần mua, mã ưu đãi, kịch bản chăm sóc và từ khoá cấm **riêng của số** đi theo. Quyền của nhân viên/phòng ban đơn vị cũ trên số, người phụ trách khách, ghim, nhắc nhở bị gỡ; dịch vụ, chương trình ưu đãi, kịch bản dùng chung ở lại đơn vị cũ. Số tự kết nối lại ở đơn vị mới; quản trị viên đơn vị mới phân quyền lại cho nhân viên |
| Chuyển một nhân viên sang cơ sở khác mà không tạo lại tài khoản | **Chi tiết & quản trị viên**, mục **Tài khoản của đơn vị** → **Chuyển cơ sở** cạnh tên người đó (tìm nhanh theo tên, mã nhân viên, tên đăng nhập). Giữ tên đăng nhập, mật khẩu, tên, mã nhân viên; gỡ phòng ban, quyền số Zalo, khách đang phụ trách và chức vụ ở cơ sở cũ. Chi tiết ở mục 4.5 |
| Tạm ngưng một đơn vị (hết hạn dùng…) | **Khoá**: mọi người của đơn vị bị đăng xuất ngay, các số Zalo ngừng kết nối, chăm sóc tự động dừng. Dữ liệu **vẫn giữ**; **Mở khoá** để dùng lại |

> Quản trị hệ thống **không** xem được khách, tin nhắn hay cài đặt của đơn vị; với nhân viên chỉ thấy tên, tên đăng nhập, mã nhân viên và số khách đang phụ trách (để chuyển cơ sở). Mọi việc vận hành bên trong đơn vị do quản trị viên đơn vị làm. Kết nối máy bán hàng (POS) cũng dùng khoá API riêng của từng đơn vị (mục 4.9).


---

### 3.3 Tài khoản của tôi

Bấm **ảnh đại diện** ở góc dưới thanh bên trái. Trang **Tài khoản của tôi** gồm:

- **Thông tin chung**: tên đăng nhập, vai trò, đơn vị (kèm mã đơn vị), ngày tạo.
- **Phạm vi làm việc** (nhân viên và quản trị viên đơn vị): các phòng ban bạn thuộc và các số Zalo bạn được dùng (*nhận khách mới*, *chỉ xem* nếu có).
- **Thông tin cá nhân**: tự sửa tên hiển thị, số điện thoại, email. Tên đăng nhập và vai trò do quản trị viên đổi.
- **Đổi mật khẩu**: nhập mật khẩu hiện tại và mật khẩu mới. Bạn vẫn đăng nhập trên thiết bị đang dùng; các thiết bị khác bị đăng xuất.
- Nút **Đăng xuất** ở cuối trang.

## 4. Dành cho quản trị viên

Các chức năng quản trị nằm trong nhóm **⚙ Quản lý** trên menu (bấm để xổ ra / thu lại; khi menu thu gọn, bấm biểu tượng để hiện danh sách). Trên điện thoại là tab **Quản lý** ở thanh dưới.

### 4.1 Liên kết số Zalo

1. Vào **📱 Số Zalo** rồi bấm **+ Liên kết số Zalo**.
2. Một mã QR hiện ra. Trên **điện thoại của số Zalo cần liên kết**: mở app Zalo, bấm biểu tượng **quét mã QR**, quét mã trên màn hình rồi bấm **Đăng nhập**.
3. Màn hình báo **"Liên kết thành công"**. Số Zalo xuất hiện trong danh sách với trạng thái **● Đang kết nối** (chấm xanh).

![Hộp thoại liên kết bằng mã QR](images/03-lien-ket-qr.png)

> Mã QR tự làm mới nếu hết hạn. **Không chụp hay gửi mã QR cho người khác**: ai quét mã đó cũng có thể liên kết Zalo của họ vào hệ thống của bạn.

![Danh sách số Zalo đã liên kết](images/02-so-zalo.png)

**Ý nghĩa các trạng thái**

| Trạng thái | Ý nghĩa | Cần làm |
|---|---|---|
| ● Đang kết nối (xanh) | Hoạt động bình thường | — |
| ● Đang kết nối lại… (cam) | Mạng chập chờn, hệ thống đang tự kết nối lại | Chờ 1–2 phút |
| ● Đã ngắt (xám) | Quản trị viên đã tạm ngắt hoặc gỡ liên kết | Bấm **Kết nối lại** hoặc **Liên kết lại** |
| ● Hết phiên (đỏ) | Zalo đã đăng xuất phiên này, thường do chủ tài khoản đăng nhập **Zalo Web** ở nơi khác | Bấm **Liên kết lại** và quét QR lần nữa |

**Các nút thao tác**

- **Tạm ngắt**: ngừng nhận và gửi tin qua số này, vẫn giữ phiên đăng nhập. Bấm **Kết nối lại** để dùng tiếp.
- **Gỡ liên kết**: xoá phiên đăng nhập Zalo khỏi hệ thống. **Lịch sử hội thoại vẫn được giữ.** Muốn dùng lại phải quét QR.
- **Đồng bộ tin bị lỡ**: xin Zalo gửi lại các tin tới trong lúc SaleKit không nghe được, rồi thêm vào đúng hội thoại (tin đã có thì bỏ qua). Dùng khi nghi có tin bị sót.

**Tin tới trong lúc ngắt kết nối**

Mỗi khi số Zalo nối lại (mạng chập chờn, máy chủ khởi động lại, bấm **Kết nối lại**, hoặc **quét QR liên kết lại** sau khi bị đá ra), hệ thống tự xin Zalo gửi lại tin bị lỡ của cả chat riêng và nhóm, kể cả tin nhân viên trả lời từ điện thoại trong lúc đó. Chỉ lấy được tin trong **48 giờ** gần nhất.

> **Không mở Zalo Web hoặc Zalo PC cho số đã liên kết.** Zalo chỉ cho mỗi số một phiên web, nên SaleKit sẽ bị đá ra và số chuyển sang *Cần liên kết lại*. Khi đó quét QR liên kết lại, tin trong lúc bị đá ra sẽ tự về. Dùng Zalo trên điện thoại song song thì không sao.

### 4.2 Thêm nhân viên

1. Vào **👥 Nhân viên & phân quyền** rồi bấm **+ Thêm nhân viên**.
2. Điền **Tên hiển thị** (khách không thấy, chỉ dùng nội bộ), **Tên đăng nhập** và **Mật khẩu ban đầu** (ít nhất 8 ký tự). **Mã nhân viên** (VD `NV001`), **Số điện thoại**, **Email**, **Ghi chú** (VD ca làm, chi nhánh) không bắt buộc.
   - **Mã nhân viên** gồm chữ không dấu, số, dấu chấm, gạch dưới, gạch ngang (tối đa 32 ký tự), **không trùng** trong đơn vị (không phân biệt hoa thường). Mã hiện cạnh tên đăng nhập trong danh sách và trong hồ sơ; gõ mã vào ô **Tìm** để ra đúng người cần sửa. Mã giữ nguyên khi nhân viên chuyển cơ sở (xem 4.5).
3. Chọn **Vai trò**: *Nhân viên*, hoặc *Quản trị viên* nếu cần toàn quyền. Có thể chọn luôn **Chức vụ** (xem 4.3).
4. Bấm **Tạo**, rồi gửi tên đăng nhập và mật khẩu cho nhân viên.

![Form thêm nhân viên](images/05-them-nhan-vien.png)

![Danh sách nhân viên](images/04-nhan-vien.png)

**Menu ⋯ của từng nhân viên.** Mọi thao tác nằm trong nút **⋯** cuối dòng:

| Nhóm | Thao tác |
|---|---|
| Hồ sơ | **Xem hồ sơ** (mở khung chi tiết bên phải: tài khoản, vai trò, chức vụ, phòng ban, số Zalo, bảo mật, thiết bị), **Sửa hồ sơ** |
| Vai trò và quyền | **Đổi loại tài khoản** (Nhân viên / Quản trị viên), **Gán chức vụ**, **Gán phòng ban**, **Phân quyền số Zalo** |
| Khách đang phụ trách | **Chuyển khách đã chọn** (một hoặc vài khách), **Bàn giao toàn bộ khách** (xem 4.5) |
| Bảo mật | **Đặt lại mật khẩu**, **Bảo mật** (đăng xuất khỏi mọi thiết bị, buộc đổi mật khẩu), **Thiết bị và lịch sử** (các lần đăng nhập, đăng nhập sai, đổi mật khẩu, bị khoá…) |
| | **Vô hiệu hoá** / **Kích hoạt lại**, **Xoá nhân viên** |

Bấm vào tên nhân viên cũng mở khung chi tiết. Cột **Đăng nhập gần nhất** giúp phát hiện tài khoản lâu không dùng. Ô **Tìm** phía trên danh sách lọc theo tên, mã nhân viên, tên đăng nhập hoặc số điện thoại.

**Sửa thông tin nhân viên:** chọn **Sửa hồ sơ** ở menu ⋯ của người đó để đổi tên hiển thị, mã nhân viên (để trống = bỏ mã), tên đăng nhập, vai trò, số điện thoại, email, ghi chú. Đổi tên đăng nhập thì lần sau người đó đăng nhập bằng tên mới. Phòng ban và quyền theo số Zalo đổi ở nút **Phân quyền**; tên, mô tả, thành viên của phòng ban đổi ở thẻ **Phòng ban** (nút **Sửa**, **Thành viên**, **Xoá**).

**Xoá nhân viên:** bấm **Xoá**. Chỉ xoá được người **chưa có lịch sử làm việc** (VD tạo nhầm). Người đã nhắn tin, thao tác hay tạo dữ liệu thì hệ thống báo dùng **Khoá** để giữ lại lịch sử. Người còn đang phụ trách khách phải **bàn giao khách** trước.

> Nhân viên mới tạo **chưa thấy gì** cho tới khi bạn đưa họ vào một phòng ban có quyền, hoặc cấp quyền riêng ở bước Phân quyền.

### 4.3 Phân quyền

SaleKit phân quyền theo **hai lớp tách bạch**:

| Lớp | Quyết định | Cấp ở |
|---|---|---|
| **Chức vụ** | Được dùng **trang quản lý nào** (mã ưu đãi, chăm sóc tự động, từ khoá cấm, nhân viên…) | tab **Chức vụ** |
| **Phòng ban + quyền riêng** | Được dùng **số Zalo nào**, thấy **khách nào**, được gửi tin, xem SĐT… | tab **Phòng ban** và nút **Phân quyền số Zalo** |

Quản trị viên luôn có mọi quyền. Nhân viên **chưa có chức vụ** vẫn làm việc bình thường: Tin nhắn, Danh bạ, xác nhận mã ưu đãi.

**Chức vụ và quyền chức năng**

1. Vào **👥 Nhân viên & phân quyền**, tab **Chức vụ**, bấm **+ Tạo chức vụ**.
2. Đặt tên (VD *Thu ngân trưởng*, *Trưởng CSKH*, *Quản lý nhân sự*), mô tả, rồi tick các **quyền chức năng** theo nhóm. Bấm **Tạo chức vụ**.
3. Gán chức vụ cho nhân viên: menu **⋯ → Gán chức vụ** (hoặc trong khung chi tiết, dòng Chức vụ → **Đổi**).

Mỗi thẻ chức vụ hiện các quyền và số người đang giữ. Sửa quyền của chức vụ thì mọi người giữ chức vụ đó được tải lại quyền ngay. Tab **Quyền truy cập** liệt kê toàn bộ quyền chức năng và chức vụ nào đang có từng quyền (chỉ để tra cứu).

| Quyền chức năng | Mở |
|---|---|
| Quản lý mã ưu đãi | Mã ưu đãi: Danh sách mã, Báo cáo; phát mã trong khung chat |
| Chương trình khuyến mãi | Mã ưu đãi: Chương trình KM |
| Chăm sóc tự động | Trang Chăm sóc tự động |
| Trợ lý AI | Trang Trợ lý AI: bật AI cho đơn vị, khoá API, kiến thức, nhật ký |
| Kết nối máy bán hàng | Khoá kết nối POS, nhập lần mua từ CSV |
| Quản lý số Zalo | Trang Số Zalo |
| Nhóm Zalo & gửi hàng loạt | Quản lý nhóm Zalo (từ trang Danh bạ) |
| Từ khoá cấm | Trang Từ khoá cấm |
| Phản hồi khách | Trang Phản hồi khách |
| Nhân viên & chức vụ | Trang Nhân viên & phân quyền |
| Thông tin đơn vị | Trang Thông tin đơn vị |

> Người có quyền **Nhân viên & chức vụ** nhưng không phải quản trị viên **không tự nâng quyền được**: không sửa được tài khoản quản trị viên, không đổi loại tài khoản, không đổi chức vụ / phòng ban của chính mình, và chỉ gán hoặc tạo chức vụ có quyền nằm trong quyền của mình.

**Quyền trên số Zalo**

Nhân viên nhận quyền theo từng số Zalo từ hai nguồn, **cộng lại với nhau**:

- **Phòng ban** họ thuộc: cấp một lần cho cả nhóm, người mới chỉ cần đưa vào phòng ban.
- **Quyền riêng** của từng người: dùng cho trường hợp đặc biệt (VD một sale được thêm số Zalo của chi nhánh khác).

Một quyền được bật ở bất kỳ nguồn nào thì nhân viên có quyền đó. Sau khi lưu, màn hình của nhân viên **tự cập nhật ngay**, không cần đăng nhập lại.

**Phân quyền theo phòng ban (nên dùng)**

1. Vào **👥 Nhân viên & phân quyền**, chọn tab **Phòng ban**, bấm **+ Thêm phòng ban**. Đặt tên theo cách cửa hàng bạn tổ chức, VD *Lễ tân*, *Kỹ thuật viên*, *Thu ngân*, *Sale chi nhánh 1*. Tên không trùng trong cùng đơn vị.
2. Bấm **Phân quyền** ở dòng phòng ban: tick các số Zalo, chọn mẫu quyền, chỉnh từng quyền nếu cần, bấm **Lưu**.
3. Bấm **Thành viên**, tick những nhân viên thuộc phòng ban, bấm **Lưu**.

Đổi quyền của phòng ban thì mọi thành viên được cập nhật cùng lúc. **Xoá** phòng ban thì thành viên mất các quyền nhận từ phòng ban đó; quyền riêng vẫn giữ.

Ở tab **Nhân viên**, cột **Phòng ban** cho biết mỗi người thuộc đâu; ô **Phòng ban** phía trên bảng lọc theo phòng ban (hoặc *Chưa thuộc phòng ban nào*). Quản trị viên đã có toàn quyền nên không cần vào phòng ban.

**Phân quyền cho từng người**

Chọn **⋯ → Phân quyền số Zalo** ở dòng của nhân viên:

1. Phần **Phòng ban**: bấm để chọn hoặc bỏ các phòng ban của người này.
2. Phần **Quyền riêng**: mỗi số Zalo là một ô. Dòng màu xanh lá trong ô cho biết quyền **đã có từ phòng ban**; chỉ cần tick thêm những gì phòng ban chưa có.
3. **Tick vào số Zalo** để cấp riêng số đó, chọn nhanh một **mẫu quyền**, rồi chỉnh thêm từng quyền nếu cần.
4. Bấm **Lưu**.

Cột **Số Zalo được dùng** ở tab Nhân viên luôn hiện quyền **thực tế** (phòng ban + quyền riêng).

![Hộp thoại phân quyền](images/06-phan-quyen.png)

**Sáu quyền trên mỗi số Zalo**

| Quyền | Bật | Tắt |
|---|---|---|
| **Thấy khách chưa phân công** | Thấy cả khách mới, chưa ai nhận | Chỉ thấy khách mình phụ trách |
| **Gửi tin** | Nhắn tin cho khách | Chỉ xem, ô nhập tin bị khoá |
| **Xem số điện thoại** | Thấy đầy đủ SĐT | SĐT bị che, ví dụ `•••••••777`, **kể cả số khách gõ trong tin nhắn** |
| **Nhận / giao khách** | Tự nhận khách, giao khách cho người khác, gỡ người phụ trách | Không đổi được người phụ trách |
| **Quản lý nhóm Zalo** | Thêm, xoá, duyệt thành viên; đổi tên, cài đặt và link mời của nhóm mình thấy | Chỉ xem danh sách thành viên |
| **Xác nhận mã ưu đãi** | Tra và xác nhận mã của **mọi khách** trên số Zalo này, kể cả khách không phụ trách. Dành cho thu ngân, lễ tân | Chỉ xác nhận được mã của khách mình thấy (nếu có quyền Gửi tin) |

**Ba mẫu quyền có sẵn**

| Mẫu | Dùng cho | Quyền bật |
|---|---|---|
| **Sale / KTV** | Người chỉ chăm sóc khách của mình | Gửi tin |
| **Lễ tân / CSKH trực** | Người nhận khách mới, chia khách, thu ngân | Tất cả 6 quyền |
| **Giám sát (chỉ xem)** | Quản lý ca, kiểm tra chất lượng | Thấy khách chưa phân công, xem SĐT |

### 4.4 Từ khoá cấm

Dùng để **ngăn nhân viên gửi nội dung không được phép**, ví dụ mời khách chuyển khoản riêng hoặc xin Zalo riêng.

1. Vào **🚫 Từ khoá cấm**.
2. Nhập từ khoá, **mỗi dòng một từ**, rồi chọn áp dụng cho **mọi số Zalo** hay một số cụ thể. Bấm **Thêm**.
3. Khi nhân viên gửi tin có chứa từ khoá, **tin bị chặn, không tới được khách**. Nhân viên thấy thông báo đỏ, và lần vi phạm được ghi vào bảng **"Tin nhắn đã bị chặn gần đây"**.

![Trang từ khoá cấm](images/13-tu-khoa-cam.png)

> Hệ thống so khớp **không phân biệt hoa thường và dấu tiếng Việt**: từ khoá "chuyển khoản riêng" chặn được cả "CHUYEN KHOAN RIENG".

### 4.5 Chuyển khách, chuyển cơ sở và khi nhân viên nghỉ việc

**Chuyển một vài khách sang người khác** (VD chia bớt khách cho người mới, đổi người chăm sóc vài khách):

1. Ở menu **⋯** của nhân viên đang phụ trách, chọn **Chuyển khách đã chọn** (hoặc bấm **Chuyển khách** ở dòng *Đang phụ trách* trong hồ sơ).
2. Danh sách hiện mọi khách người đó đang phụ trách, kèm số Zalo và lần nhắn gần nhất. Tích chọn một hoặc vài khách (ô **Tìm** để lọc theo tên khách hoặc số Zalo, **Chọn tất cả** để chọn nhanh những khách đang hiện).
3. Chọn **Chuyển cho** ai rồi bấm **Chuyển … khách**. Khách không chọn vẫn ở lại người cũ.

Người cũ mất khách và người mới thấy khách ngay (không cần tải lại trang). **Lịch sử phân công** trong khung thông tin khách ghi "(chuyển khách)", kèm người thao tác.

> Ai làm được: quản trị viên, người có quyền **Quản lý nhân viên** (qua chức vụ), hoặc nhân viên có quyền **Giao khách** trên số Zalo của những khách đó (chỉ thấy và chuyển khách thuộc các số mình được giao khách, không chuyển cho chính mình, không đụng khách của quản trị viên).
>
> Người nhận là nhân viên thì phải **được cấp quyền vào số Zalo** của mọi khách đã chọn. Nếu chưa, hộp thoại báo số Zalo còn thiếu và không cho chuyển.

**Chuyển nhân viên sang cơ sở khác** (không cần tạo lại tài khoản):

Việc này do **Quản trị hệ thống** làm ở trang **Quản trị hệ thống** (xem 3.2): mở đơn vị đang chứa người đó, ở phần **Tài khoản của đơn vị** bấm **Chuyển cơ sở** cạnh tên, chọn đơn vị đích, tích ô xác nhận rồi bấm **Chuyển cơ sở**.

| | |
|---|---|
| **Giữ nguyên** | Tên đăng nhập, mật khẩu, tên hiển thị, mã nhân viên, số điện thoại / email / ghi chú, loại tài khoản (nhân viên / quản trị viên), lịch sử đăng nhập, tin nhắn nhanh riêng |
| **Bị gỡ ở cơ sở cũ** | Thành viên các **phòng ban**; **quyền vào các số Zalo** (cả quyền riêng lẫn quyền theo phòng ban); **khách đang phụ trách** (khách thành "chưa ai phụ trách", lịch sử phân công ghi "(chuyển sang cơ sở khác)"); **chức vụ**; ghim, tắt thông báo, ẩn hội thoại; nhắc nhở chưa phản hồi; đăng ký thông báo đẩy |
| **Ở lại cơ sở cũ** | Tin đã gửi (vẫn hiện tên người gửi), lịch sử phân công, mã ưu đãi đã phát… Cơ sở cũ không còn thấy tài khoản này trong danh sách nhân viên |

Sau khi chuyển, người đó bị **đăng xuất** khỏi mọi thiết bị; đăng nhập lại bằng tên và mật khẩu cũ là vào thẳng cơ sở mới. Quản trị viên cơ sở mới gán phòng ban, chức vụ và quyền số Zalo cho họ.

> Nên **chuyển khách cho người khác trước** khi chuyển cơ sở, để khách không bị bỏ trống người phụ trách.
>
> Hệ thống chặn chuyển khi cơ sở đích **đã có cùng tên đăng nhập** hoặc **cùng mã nhân viên** (đổi tên / mã của một trong hai người trước), và khi người đó là **quản trị viên duy nhất** còn hoạt động của cơ sở cũ.

**Khi nhân viên nghỉ việc**

**Bước 1. Bàn giao khách**

1. Ở menu **⋯** của nhân viên, chọn **Bàn giao toàn bộ khách**.
2. Chọn **người nhận**. Có thể giới hạn chỉ bàn giao khách trên một số Zalo.
3. Bấm **Bàn giao**. Toàn bộ khách của người cũ chuyển sang người mới, có ghi lịch sử "(bàn giao)".

![Bàn giao khách](images/14-ban-giao.png)

> Nếu người nhận là nhân viên, họ phải **được cấp quyền vào số Zalo** của những khách đó. Nếu chưa, hệ thống sẽ báo để bạn cấp quyền trước. Muốn chia khách cho nhiều người thì dùng **Chuyển khách đã chọn** nhiều lần.

**Bước 2. Khoá tài khoản**

Chọn **⋯ → Vô hiệu hoá**. Nhân viên bị **đăng xuất ngay lập tức** trên mọi thiết bị. Chọn **Kích hoạt lại** để cho dùng lại. Mọi lần khoá, mở khoá, đặt lại mật khẩu đều ghi trong **Thiết bị và lịch sử**.

**Đổi mật khẩu cho nhân viên:** bấm **Đổi mật khẩu**. Phiên đăng nhập cũ của người đó hết hiệu lực ngay.

### 4.6 Chăm sóc khách tự động

Vào **🤖 Chăm sóc tự động**. Hệ thống tự chia khách thành từng nhóm, rồi nhắn qua **chính số Zalo đang chăm khách đó**:

| Nhóm khách | Ai thuộc nhóm |
|---|---|
| Sinh nhật hôm nay | Khách có ngày sinh là hôm nay |
| Hỏi thăm sau khi mua | Khách vừa mua 1–3 ngày trước |
| Chuỗi chăm sóc sau mua (nhiều bước) | Tin theo mốc D+1, D+7, D+30… tính từ lần mua gần nhất |
| Đến hạn quay lại | Đã đến chu kỳ của dịch vụ khách mua (VD gội đầu 21 ngày) |
| Đã hỏi nhưng chưa chốt | Khách hỏi, shop đã trả lời, khách im lặng 3–14 ngày và chưa mua |
| Mới mua 1 lần | Mua lần đầu 30–179 ngày trước, chưa quay lại |
| Lâu chưa quay lại | Lần mua gần nhất 90–179 ngày trước |
| Ngủ đông | Lần mua gần nhất từ 180 ngày trở lên |
| Cảm ơn người giới thiệu | Gửi khi người được giới thiệu mua lần đầu (xem mục 4.9) |

**Tab Tổng quan** cho biết số tin đã gửi, đang chờ, bị bỏ qua; số khách trong từng nhóm; và **hiệu quả theo kịch bản**: bao nhiêu khách phản hồi trong 7 ngày, bao nhiêu khách quay lại mua trong 90 ngày, bao nhiêu mã ưu đãi đã dùng.

![Tổng quan chăm sóc tự động](images/15-cham-soc-tong-quan.png)

**Tạo kịch bản** (tab **Kịch bản** → **+ Tạo kịch bản**):

1. Đặt **tên**, chọn **nhóm khách**.
2. **Gửi qua số Zalo**: để mặc định "Mọi số" thì khách nhắn với số nào sẽ được nhắn lại bằng số đó.
3. **Kiểu**:
   - **Tự động**: hệ thống quét định kỳ và gửi cho khách mới vào nhóm.
   - **Chiến dịch**: chỉ gửi khi bạn bấm **Chạy ngay**.
4. Viết **nội dung**. Nên viết **ít nhất 3 biến thể**; mỗi khách nhận ngẫu nhiên một biến thể để tin không bị rập khuôn. Dùng biến để cá nhân hoá:

   | Biến | Được thay bằng |
   |---|---|
   | `{ten}` | Tên khách (chữ cuối của tên, hoặc biệt danh) |
   | `{dich_vu}` | Dịch vụ mua gần nhất |
   | `{so_ngay}` | Số ngày kể từ lần mua |
   | `{voucher}` `{uu_dai}` `{han_dung}` | Mã ưu đãi, mô tả ưu đãi ("giảm 15%"), hạn dùng |
   | `{ma_gioi_thieu}` | Mã giới thiệu bạn bè của khách |

5. Muốn tặng quà, tick **🎁 Kèm mã ưu đãi riêng cho từng khách** và chọn mức giảm (% hoặc số tiền), hạn dùng, hoá đơn tối thiểu. **Mã chỉ được tạo khi tin thật sự gửi đi**; gửi lỗi thì mã tự huỷ.
6. Bấm **👁 Xem trước người nhận** để xem ai sẽ nhận và nội dung cụ thể, **chưa gửi gì**. Sau đó bấm **Lưu**.

![Sửa kịch bản nhắc quay lại theo chu kỳ](images/16-kich-ban.png)

**Chuỗi nhiều bước sau mua**: chọn nhóm "Chuỗi chăm sóc sau mua". Mỗi bước có **số ngày sau khi mua** và nội dung riêng, ví dụ D+1 hỏi cảm nhận, D+7 hỏi thăm, D+30 tặng mã mời quay lại. Khách mua lại thì chuỗi bắt đầu lại từ đầu. Tick **"Khách đã trả lời ở bước trước thì dừng các bước sau"** để không làm phiền khách đang trò chuyện.

![Chuỗi chăm sóc 3 bước sau mua](images/17-chuoi-sau-mua.png)

**Tab Hàng đợi & lịch sử** liệt kê từng tin: **chờ gửi**, **đã gửi**, **bỏ qua** (kèm lý do), **đã huỷ**. Bấm **↻ Quét & gửi ngay** để chạy một lượt ngay thay vì đợi lịch. Tin đang chờ có thể huỷ từng tin.

![Hàng đợi và lịch sử tin tự động](images/18-hang-doi.png)

> **Khách nhắn lại thì tin đang chờ tự huỷ** để nhân viên trực tiếp trò chuyện. Khách nhắn "dừng", "stop", "không nhận tin"… thì hệ thống **ngưng hẳn** gửi tin tự động cho khách đó.

### 4.7 Dịch vụ, lần mua và chu kỳ nhắc

Tin "đến hạn quay lại", "sau khi mua" và chuỗi nhiều bước cần biết **khách đã mua gì, lúc nào**. Có 4 cách ghi lần mua:

1. **Tab Dịch vụ & lần mua → Nhập lần mua từ file (CSV)**: mỗi dòng `số điện thoại, dịch vụ, ngày, số tiền`. Hệ thống khớp khách theo SĐT đã lưu trong hội thoại; nhập lại cùng file không bị trùng.
2. Nhân viên bấm **+ Ghi nhận** trong panel chăm sóc ở khung chat (mục 5.5).
3. Khi **xác nhận mã ưu đãi**, hệ thống tự ghi một lần mua.
4. **Máy bán hàng (POS)** tự gửi đơn sang (mục 4.9).

Trong bảng dịch vụ, cột **Chu kỳ** là số ngày sau đó sẽ nhắc khách quay lại (VD gội đầu 21 ngày, chăm sóc da 30 ngày). Để trống nếu dịch vụ không cần nhắc.

![Dịch vụ, chu kỳ nhắc và nhập lần mua](images/19-dich-vu-lan-mua.png)

### 4.8 Cài đặt an toàn khi gửi tự động

Zalo cá nhân **không có kênh gửi tin chính thức** cho phần mềm. Gửi dồn dập dễ bị Zalo hạn chế số. Tab **Cài đặt an toàn** có sẵn các giới hạn mặc định hợp lý:

| Cài đặt | Mặc định | Ý nghĩa |
|---|---|---|
| Công tắc tổng | Bật | Tắt để **dừng khẩn** mọi tin tự động |
| Giờ yên lặng | 20:00 – 08:30 | Không gửi trong khoảng này |
| Tối đa mỗi số Zalo / ngày | 40 tin | |
| Giãn cách giữa 2 tin | 45–120 giây (ngẫu nhiên) | |
| Tối đa mỗi khách / 7 ngày | 2 tin | |
| Nghỉ giữa 2 kịch bản khác nhau | 30 ngày | Trừ tin sinh nhật |
| Không chen vào cuộc trò chuyện | 48 giờ | Khách hoặc nhân viên vừa nhắn thì chưa gửi |
| Tin chờ quá lâu thì bỏ | 72 giờ | |
| Từ khoá từ chối nhận tin | dừng, stop, huỷ… | Khách nhắn đúng câu này thì ngưng gửi |

Số Zalo nào **lỗi gửi 3 lần liên tiếp** sẽ tự tạm dừng gửi tự động. Kiểm tra số đó trên điện thoại rồi bấm **Bật lại**.

![Cài đặt an toàn](images/20-cai-dat-an-toan.png)

### 4.9 Giới thiệu bạn bè và kết nối máy bán hàng (POS)

**Giới thiệu bạn bè** (tab **Giới thiệu bạn & POS**):

1. Bật chương trình và đặt **quà chào mừng cho bạn mới** và **quà cảm ơn cho người giới thiệu** (mức giảm, hạn dùng), cùng số lượt tối đa mỗi tháng cho một người giới thiệu.
2. Mỗi khách có một **mã giới thiệu** riêng (xem trong panel chăm sóc ở khung chat, hoặc chèn vào tin bằng biến `{ma_gioi_thieu}`).
3. Khi bạn mới nhắn tới và đưa mã, nhân viên nhập mã vào panel chăm sóc của bạn mới. Bạn mới nhận **quà chào mừng ngay**.
4. Khi bạn mới **mua lần đầu**, người giới thiệu tự nhận **quà cảm ơn**. Nếu bật kịch bản "Cảm ơn người giới thiệu", hệ thống tự nhắn kèm mã quà.

**Kết nối POS**: bấm **Tạo khoá** để lấy khoá kết nối (chỉ hiện một lần), rồi đưa cho bên cung cấp phần mềm bán hàng. Mỗi khi khách thanh toán, POS gửi đơn sang SaleKit: hệ thống ghi lần mua, đánh dấu mã ưu đãi đã dùng và ghi nhận giới thiệu. Chi tiết kỹ thuật: [tich-hop-pos.md](../tich-hop-pos.md).

![Giới thiệu bạn bè và kết nối POS](images/21-gioi-thieu-pos.png)

### 4.10 Quản lý mã ưu đãi

Vào **🎟 Mã ưu đãi**. Quản trị viên có thêm ba tab:

**📋 Danh sách mã**: lọc theo trạng thái (còn hiệu lực, đã dùng, hết hạn, đã huỷ), nguồn cấp, ngày cấp hoặc ngày dùng; tìm theo mã hoặc tên khách; **⬇ Xuất Excel (CSV)**.

![Danh sách mã ưu đãi](images/24-danh-sach-ma.png)

Bấm **Chi tiết** để xem **lịch sử của mã** (ai cấp, ai xác nhận, hoàn tác, gia hạn, huỷ) và thao tác:

| Thao tác | Dùng khi |
|---|---|
| **Xác nhận dùng** | Khách dùng mã nhưng chưa ai xác nhận |
| **⏳ Gia hạn** | Khách xin thêm thời gian. Dùng được cả cho mã **đã hết hạn** |
| **Huỷ mã** | Cấp nhầm. Cần ghi lý do |
| **↩️ Hoàn tác lần dùng** | Thu ngân xác nhận nhầm. Mã trở lại chưa dùng, lần mua ghi lúc xác nhận bị xoá. Cần ghi lý do |

![Chi tiết và lịch sử một mã](images/25-chi-tiet-ma.png)

**📊 Báo cáo**: số mã đã cấp, đã dùng, tỉ lệ dùng, doanh thu hoá đơn có mã, tổng tiền đã giảm; chia **theo nguồn cấp mã** (kịch bản nào kéo khách quay lại tốt) và **theo người xác nhận** (đối soát thu ngân).

![Báo cáo mã ưu đãi](images/26-bao-cao-ma.png)

> Cấp mã tay cho một khách: mở hội thoại của khách, panel chăm sóc → **+ Cấp mã**.

**🏷 Chương trình KM**: tạo chương trình khuyến mãi dùng **một mã chung** cho mọi khách (VD `TET2027`) để in poster, đăng fanpage, gửi nhóm Zalo.

1. Bấm **+ Tạo chương trình**. Nhập tên, mã, ưu đãi (% có thể đặt mức giảm tối đa, hoặc số tiền), hoá đơn tối thiểu, từ ngày đến ngày, tổng số lượt và số lượt mỗi khách (bỏ trống = không giới hạn).
2. Thu ngân nhập mã chung ở tab **✅ Xác nhận mã** như mã thường. Chọn khách (bắt buộc nếu giới hạn lượt mỗi khách), nhập hoá đơn, bấm **Xác nhận áp mã**.
3. Trên danh sách: **Tạm dừng / Chạy tiếp**, **Kết thúc**, **Sửa**, **Xoá** (khi chưa có lượt dùng).
4. Bấm **📊 Thống kê** để xem lượt dùng, số khách, khách mới, doanh thu, tiền đã giảm, theo ngày, theo người xác nhận; hoàn tác lượt dùng nhập nhầm; xuất CSV.

Chi tiết: [Mã ưu đãi – mục 5](../ma-uu-dai.md#5-chương-trình-khuyến-mãi--mã-chung-admin-tạo-mọi-thu-ngân-áp-mã).

### 4.11 Quản lý nhóm Zalo

Vào **📇 Danh bạ**, bấm **Quản lý nhóm & gửi hàng loạt** (góc trên bên phải):

- **Danh sách nhóm**: bấm **↻ Đồng bộ** để lấy các nhóm mà số Zalo đang tham gia. Bảng cho biết số thành viên, **vai trò của shop** (trưởng nhóm, phó nhóm hay thành viên) và số yêu cầu vào nhóm đang chờ duyệt. Bấm **+ Tạo nhóm** để lập nhóm mới từ danh sách SĐT.
- **Gửi vào nhiều nhóm**: soạn **tin nhắn**, **bình chọn** hoặc **ghi chú** (có thể ghim), chọn nhóm, gửi ngay hoặc hẹn giờ. Hệ thống gửi **cách nhau 1–3 phút** trên mỗi số Zalo, tối đa 30 nhóm/ngày; theo dõi tiến độ và huỷ phần chưa gửi được.
- **Nhật ký**: mọi thao tác trên nhóm (ai làm, lúc nào, kết quả).
- **Giới hạn an toàn**: số người được thêm vào nhóm mỗi ngày, khoảng cách giữa các lần gửi.

![Danh sách nhóm Zalo](images/28-trang-nhom-zalo.png)

![Gửi bình chọn vào nhiều nhóm](images/29-gui-nhieu-nhom.png)

> Phần lớn thao tác quản lý (thêm/xoá người, duyệt, cài đặt) cần số Zalo của shop là **trưởng hoặc phó nhóm**.

---

### 4.12 Thông tin đơn vị

Vào **Quản lý → Thông tin đơn vị**. Bấm **Tải logo lên** để chọn logo của đơn vị (PNG, JPG, WebP hoặc SVG; hệ thống tự thu nhỏ). Logo hiện trên menu của mọi người trong đơn vị, bấm **Đổi logo** / **Xoá logo** khi cần. Cũng tại đây, cập nhật **tên đơn vị**, số điện thoại, email, địa chỉ, website/fanpage và giới thiệu ngắn, rồi bấm **Lưu thông tin**. Tên mới hiện ngay trên menu của mọi người trong đơn vị.

Trang này cũng có **mã đơn vị** và nút **Chép link đăng nhập**: gửi link cho nhân viên, trang đăng nhập điền sẵn mã đơn vị. Mã đơn vị chỉ ZPS đổi được (liên hệ ZPS). Chỉ quản trị viên xem và sửa được trang này.

### 4.13 Trợ lý AI tự trả lời khách

*Dành cho quản trị viên và người có quyền chức năng **Trợ lý AI**.* Trợ lý AI trả lời khách thay nhân viên trên những hội thoại được giao cho nó, và tự trả khách lại cho nhân viên phụ trách khi gặp việc cần người thật.

Vào **Quản lý → Trợ lý AI**. Trang có 4 tab:

**⚙ Cài đặt**

1. **Hãng AI và khoá API**: chọn hãng (mặc định Anthropic Claude; có thêm OpenAI, Gemini, DeepSeek, OpenRouter hoặc máy chủ AI riêng tương thích OpenAI), chọn mô hình, rồi dán **khoá API** của đơn vị. Khoá được mã hoá khi lưu và không hiện lại đầy đủ (chỉ thấy 4 ký tự cuối). Mỗi đơn vị dùng khoá và trả chi phí AI của riêng mình. Mô hình nhỏ (VD Claude Haiku) rẻ và nhanh hơn, mô hình lớn trả lời kỹ hơn.
2. **Tên trợ lý** (hiện trong khung chat cạnh tin AI gửi) và **giọng điệu**.
3. **AI được trả lời dựa trên**: thông tin đơn vị (mục 4.12), danh sách dịch vụ (mục 4.7), **sản phẩm Zalo** (tab Sản phẩm Zalo), kho kiến thức (tab Kiến thức), **câu hỏi thường gặp** bạn tự viết, và một số tin gần nhất của cuộc trò chuyện. AI được dặn **không bịa** giá, khuyến mãi, chính sách ngoài những gì được cấp.
4. **Trả lại cho nhân viên phụ trách khi**: khách mặc cả / xin giảm giá; khách khiếu nại, bực tức; khách xin gặp nhân viên; AI không chắc câu trả lời. Ngoài ra AI **luôn** trả lại khi khách gửi ảnh/tệp, khách nhắn "dừng" (từ khoá dừng nhận tin của Chăm sóc tự động), câu trả lời của AI chứa **từ khoá cấm** (mục 4.4, tin đó không được gửi), lỗi gọi AI, số Zalo bị tạm dừng gửi tự động, hoặc khi nhân viên tự nhắn vào hội thoại.
5. **Tin báo khách khi chuyển nhân viên**: VD "Dạ em chuyển anh/chị sang nhân viên tư vấn…". Để trống thì không gửi.
6. **Giới hạn an toàn**: chờ khách nhắn xong mấy giây mới trả lời (gom tin nhắn liên tiếp); mỗi khách tối đa bao nhiêu tin AI/giờ (quá thì trả cho nhân viên, tránh AI nói vòng vo); mỗi số Zalo tối đa bao nhiêu tin AI/24 giờ.
7. Bật **Cho phép dùng trợ lý AI trong đơn vị** rồi bấm **Lưu**. Tắt ô này thì mọi khách AI đang trả lời được trả ngay về nhân viên.

**🛍 Sản phẩm Zalo**: lấy sản phẩm từ **Danh mục sản phẩm** trên Zalo (tài khoản Zalo Business) để AI tư vấn đúng tên, giá, mô tả và gửi kèm link cho khách xem ảnh. Có hai cách:

- **Từ số Zalo đã kết nối**: chọn số Zalo → **Lấy danh mục**. SaleKit đọc thẳng mọi danh mục sản phẩm của số đó (số phải đang kết nối).
- **Từ link chia sẻ**: trên Zalo mở danh mục → **Chia sẻ** → **Sao chép link** (dạng `https://catalog.zalo.me/?cid=…`), dán vào ô rồi bấm **Nhập từ link**. Dùng được cả danh mục của số Zalo chưa kết nối vào SaleKit.

Sửa sản phẩm trên Zalo xong thì bấm **Đồng bộ lại** ở nguồn tương ứng (dán lại cùng link cũng là đồng bộ lại): sản phẩm mới được thêm, sản phẩm đã xoá trên Zalo bị bỏ. Bỏ chọn ô **AI dùng** ở sản phẩm hết hàng / ngừng bán để AI không nhắc tới, lựa chọn này giữ nguyên khi đồng bộ lại. Sản phẩm chưa nhập giá hiện **Liên hệ**, AI sẽ mời khách để lại số điện thoại hoặc chờ nhân viên báo giá. Danh mục Zalo không có tồn kho, nên AI không trả lời được còn hàng hay không. Nếu Zalo báo lỗi (số không phải Zalo Business, danh mục bị ẩn…), sản phẩm đã lấy trước đó vẫn được giữ và nguồn hiện dòng lỗi.

**📚 Kiến thức**: thêm tài liệu cho AI (bảng giá, chính sách đổi trả/bảo hành, hướng dẫn đặt lịch…). Mỗi câu hỏi, AI chỉ đọc vài đoạn liên quan nhất (tìm theo từ, có dấu hay không dấu đều được), nên viết rõ ràng, mỗi chủ đề một tài liệu. Bỏ chọn **Cho AI dùng tài liệu này** để tạm ẩn.

**💬 Thử hỏi AI**: gõ thử một câu khách hay hỏi để xem AI trả lời thế nào, có dùng tài liệu nào, hay sẽ chuyển nhân viên. Không gửi cho khách nào.

**📋 Nhật ký**: 200 sự kiện gần nhất: tin AI đã trả lời (mô hình, số token), lần chuyển nhân viên kèm lý do, tin bị chặn vì từ khoá cấm, lỗi, ai bật/tắt AI trên khách nào. Bấm tên khách để mở cuộc trò chuyện.

> Trợ lý AI chỉ trả lời **chat 1-1**, không trả lời trong nhóm Zalo. Tin AI gửi tính là khách **đã được trả lời** (không nhắc nhân viên ở mục Phản hồi khách).

## 5. Dành cho nhân viên

### 5.1 Màn hình tin nhắn

![Màn hình tin nhắn](images/07-hop-thu.png)

**Cột trái là danh sách khách:**

- **Hàng chip trên cùng**: chọn xem **tất cả số Zalo** hoặc chỉ một số. Chấm xanh nghĩa là số đó đang kết nối.
- **Ô tìm kiếm**: tìm theo tên hoặc biệt danh khách. Gõ từ 2 ký tự, bên dưới còn hiện mục **Trong danh bạ – chưa nhắn**: những người trong danh bạ Zalo (mục 5.8) chưa có hội thoại. Bấm vào để mở hội thoại mới và nhắn ngay. Người đang do nhân viên khác phụ trách thì hiện mờ.
- **Bộ lọc**:
  - **Tất cả**
  - **Chưa đọc**: khách có tin mới
  - **Chưa trả lời**: tin cuối cùng là của khách
  - **Của tôi**: khách mình phụ trách
  - **Chưa phân công**: khách chưa ai nhận
  - **Phân loại**: chỉ xem khách mang một thẻ phân loại (VD *Tiềm năng*)
- Mỗi khách hiển thị số tin chưa đọc (chấm đỏ), **thẻ phân loại** (nếu có), số Zalo mà khách nhắn tới, và **thẻ tên người phụ trách**. Mỗi người phụ trách có một màu riêng để dễ nhận ra ai đang giữ khách; thẻ của bạn có chữ *(tôi)*.

**Menu ⋯ của từng khách (như Zalo):** rê chuột lên một khách rồi bấm **⋯** ở góc phải, hoặc bấm chuột phải vào khách. Trên điện thoại, nút **⋯** luôn hiện ở bên phải mỗi dòng.

| Mục | Tác dụng |
|---|---|
| **Ghim / Bỏ ghim hội thoại** | Đưa khách lên đầu danh sách của **riêng bạn** |
| **Phân loại (gán thẻ)** | Gắn một thẻ: *Khách hàng, Tiềm năng, Đang tư vấn, Đã chốt, Trả lời sau, Đồng nghiệp*. Thẻ **dùng chung cả đội**: ai xem khách này cũng thấy. Cần quyền nhắn tin với khách |
| **Phân công phụ trách…** | Chọn một hoặc nhiều người phụ trách, hoặc gỡ người đang phụ trách. Chỉ hiện với người có quyền giao khách |
| **Biệt danh & ghi chú…** | Sửa nhanh biệt danh và ghi chú mà không cần mở hội thoại (giống mục 5.4) |
| **Đánh dấu chưa đọc / đã đọc** | Để nhớ quay lại trả lời sau. Chấm đỏ hiện lại cho cả đội |
| **Tắt thông báo** | Trong 1 giờ, 4 giờ, đến 8 giờ sáng, hoặc đến khi mở lại. Chỉ tắt **với bạn**: tin vẫn về, nhưng không kêu và không bật thông báo. Khách đang tắt có biểu tượng chuông gạch cạnh giờ. Bấm **Bật lại thông báo** để mở |
| **Ẩn trò chuyện** | Ẩn khách khỏi danh sách của **riêng bạn**. Muốn xem lại, gõ tên khách vào ô tìm (khách hiện thẻ *Đã ẩn*, bấm **⋯ → Bỏ ẩn trò chuyện**). Khách nhắn tin mới thì **tự hiện lại**, để không sót khách |

**Bên phải là nội dung hội thoại.** Tin nhắn mới hiện ngay, không cần tải lại trang.

**Báo tin nhắn mới (như Zalo):** khi khách nhắn, bạn được báo ngay dù đang ở trang khác của SaleKit:

- tiếng **“ting”**;
- **thông báo trên màn hình** khi bạn **không xem SaleKit**: đang ở tab khác, ứng dụng khác, thu nhỏ trình duyệt, hay **đã đóng tab SaleKit** (trình duyệt vẫn mở). Lần đầu trình duyệt hỏi, bấm **Bật thông báo** → **Cho phép**. Bấm vào thông báo để mở đúng hội thoại;
- số tin mới trên **tiêu đề tab**, VD *(3) Tin nhắn mới*;
- khi đang ở trang khác trong SaleKit: một dòng báo nhỏ ở góc dưới.

Tin của hội thoại bạn đang mở thì không báo. Mặc định chỉ báo tin **cá nhân**; muốn báo cả tin trong **nhóm** Zalo, hoặc tắt tiếng, vào **Tài khoản của tôi → Thông báo tin nhắn mới**. Bạn chỉ được báo tin của những khách mình được xem.

Kiểm tra thông báo: vào **Tài khoản của tôi → Thông báo tin nhắn mới**. Dòng **Đã bật thông báo đẩy** nghĩa là máy này sẽ được báo kể cả khi đã đóng tab; bấm **Gửi thử thông báo** để xem thông báo có hiện không. Không thấy thông báo thì kiểm tra:

- trình duyệt đã **cho phép thông báo** của trang (biểu tượng ổ khoá cạnh địa chỉ trang);
- **cài đặt máy**: macOS → *Cài đặt hệ thống → Thông báo* → cho phép trình duyệt (Chrome, Safari…), tắt *Tập trung / Không làm phiền*; Windows → *Cài đặt → Hệ thống → Thông báo*;
- SaleKit được mở bằng địa chỉ **https://**. Mở bằng `http://` (trừ trên chính máy chủ) thì chỉ báo được khi tab SaleKit còn mở.

Đóng hẳn trình duyệt thì không nhận được thông báo; mở lại trình duyệt là các thông báo trong vài giờ gần nhất hiện ra.

- Cách hiển thị giống Zalo: tin của khách ở bên trái (kèm ảnh đại diện), tin shop gửi ở bên phải (nền xanh nhạt). Các tin liên tiếp của cùng một người được gom lại, giờ gửi nằm ở tin cuối của cụm.
- Ở tin cuối của mỗi cụm **shop gửi đi**, cạnh giờ gửi có ghi:
  - **tên nhân viên** nếu gửi qua hệ thống;
  - **🤖 Tự động** nếu do kịch bản chăm sóc gửi;
  - không ghi gì nếu gửi trực tiếp từ app Zalo trên điện thoại.
- Rê chuột lên một tin để xem ngày giờ đầy đủ và ai đã gửi.
- Giao diện mặc định là nền sáng. Muốn dùng nền tối, bấm nút **🌙 Giao diện tối** ở menu bên trái (bấm lại để về nền sáng).

### 5.2 Trả lời khách

Ô soạn tin bố trí giống Zalo trên máy tính:

- **Enter** để gửi, **Shift + Enter** để xuống dòng. Ô trống thì nút bên phải là **👍**: bấm để gửi nhanh một biểu tượng thích.
- Hàng nút phía trên ô nhập, từ trái sang:

| Nút | Dùng để |
|---|---|
| 😊 **Biểu tượng cảm xúc** | Chèn emoji vào tin đang soạn |
| 🖼 **Gửi hình ảnh** | Chọn một hay nhiều ảnh (JPG, PNG, GIF, WEBP, tối đa 10 MB/ảnh) để gửi |
| 📎 **Đính kèm file** | Gửi tệp bất kỳ (tối đa 25 MB/tệp), VD bảng giá PDF |
| ⚡ **Tin nhắn nhanh** | Mở danh sách câu trả lời mẫu (cũng mở được bằng cách gõ **/**) |

- **Dán ảnh** (Ctrl/Cmd + V) vào ô nhập hoặc **kéo thả** ảnh, tệp vào khung chat là gửi luôn, như trên Zalo.
- Rê chuột lên một tin để hiện nút **Sao chép** nội dung.

**Tin nhắn nhanh.** Gõ **/** rồi vài chữ của phím tắt (VD `/bang`) để hiện các câu mẫu. Dùng **↑ ↓** để chọn, **Enter** để chèn vào ô soạn tin, sửa lại nếu cần rồi gửi. Bấm **Quản lý** trong danh sách để thêm, sửa, xoá:

- **Tin của riêng bạn**: chỉ bạn thấy.
- **Tin dùng chung**: quản trị viên tạo, cả đội dùng được (VD bảng giá, địa chỉ, giờ mở cửa).

Những trường hợp không gửi được:

| Thông báo | Nguyên nhân | Cách xử lý |
|---|---|---|
| 🔒 *Bạn chỉ có quyền xem hội thoại trên số Zalo này* | Bạn không có quyền Gửi tin | Liên hệ quản trị viên |
| *Tin nhắn chứa từ khoá bị cấm: "…"* | Tin có từ khoá bị cấm | Sửa lại nội dung |
| *Số Zalo này đang mất kết nối…* | Số Zalo đang mất kết nối | Báo quản trị viên liên kết lại |

![Tin nhắn bị chặn vì chứa từ khoá cấm](images/12-chan-tu-khoa.png)

Nếu không có quyền xem số điện thoại, bạn sẽ thấy SĐT bị che như `•••••••777`, cả trên đầu hội thoại lẫn trong nội dung tin nhắn.

![Nhân viên chỉ thấy khách của mình, SĐT bị che](images/11-nhan-vien-chi-thay-khach-minh.png)

### 5.3 Nhận khách và giao khách

*Chỉ dành cho người có quyền "Nhận / giao khách".* Thanh **Phụ trách** nằm ngay trên ô nhập tin:

- **✋ Nhận khách**: nhận khách về cho mình.
- **+ Giao cho…**: chọn người khác để giao khách. Danh sách chỉ gồm những người có quyền vào số Zalo đó.
- **×** cạnh tên một người: gỡ người đó khỏi khách.

![Giao khách cho nhân viên](images/08-giao-khach.png)

> Sau khi bạn giao khách cho người khác, nếu bạn không phải người phụ trách thì khách sẽ **biến khỏi danh sách của bạn**. Đây là hành vi đúng, không phải lỗi.

#### Giao cho AI trả lời

Khi đơn vị đã bật Trợ lý AI (mục 4.13), đầu thanh **Phụ trách** có ô cho biết **ai đang giữ khách**:

- **👤 Nhân viên đang giữ**: nhân viên phụ trách trả lời như bình thường.
- **🤖 (tên trợ lý) đang trả lời**: AI tự trả lời khách. Tin AI gửi có nhãn **✨ AI** dưới bong bóng tin.

Gạt công tắc **AI trả lời** để chuyển qua lại (cần quyền gửi tin cho khách đó). Bật lúc khách đang chờ thì AI trả lời luôn tin khách vừa nhắn. Muốn lấy lại khách, gạt tắt — hoặc cứ **nhắn tin cho khách**, hệ thống tự hiểu bạn đã tiếp quản và tắt AI.

Khi AI tự trả khách cho nhân viên (khách mặc cả, khiếu nại, xin gặp người, AI không chắc…), mọi người đang xem khách đó nhận thông báo, và trên khung chat hiện dòng **"🤖 AI đã chuyển khách cho nhân viên: (lý do)"**. Người phụ trách xem lại lịch sử rồi trả lời tiếp; muốn giao người khác thì dùng **+ Giao cho…** như trên.

### 5.4 Ghi chú và biệt danh khách hàng

Góc trên bên phải hội thoại có hai nút như Zalo:

- **🔍 Tìm tin nhắn**: tìm theo từ khoá trong hội thoại. Bấm một kết quả để nhảy tới tin đó.
- **▯ Thông tin hội thoại**: mở cột thông tin bên phải (hệ thống nhớ lựa chọn bật/tắt của bạn).

Cột thông tin hội thoại gồm:

- **Ghim hội thoại**: đưa khách lên đầu danh sách của **riêng bạn** (có biểu tượng ghim cạnh giờ). Bấm lại để bỏ ghim.
- **Tìm tin nhắn**: như nút 🔍.

- **Biệt danh nội bộ**: ví dụ *"Chị Thảo – trị mụn 6 buổi"*. Biệt danh hiện thay cho tên trong danh sách. **Khách không thấy.**
- **Ghi chú**: nhu cầu, lịch hẹn, lưu ý khi chăm sóc.
- **Ảnh/Video** và **File**: các ảnh, tệp đã gửi và nhận trong hội thoại, bấm để mở.
- **Lịch sử phân công**: ai đã giao khách cho ai, vào lúc nào.

![Thông tin khách hàng](images/09-thong-tin-khach.png)

### 5.5 Chăm sóc khách ngay trong khung chat

Mở **Thông tin hội thoại** rồi kéo xuống phần **🤖 Chăm sóc khách**:

- **Ngày sinh**: nhập để khách nhận lời chúc sinh nhật.
- **Không nhận tin tự động**: tick khi khách không muốn nhận tin chăm sóc.
- **Lần mua / dịch vụ**: bấm **+ Ghi nhận** sau khi khách mua, chọn dịch vụ, ngày, số tiền. Lần mua quyết định khi nào khách được nhắc quay lại.
- **Mã ưu đãi** của khách: còn hiệu lực hay đã dùng. Bấm **Dùng** khi khách thanh toán bằng mã.
- **Giới thiệu bạn bè**: **mã giới thiệu** của khách để khách gửi cho bạn bè; ô nhập mã nếu khách là người được giới thiệu.
- **Tin tự động**: các tin đang chờ gửi và đã gửi cho khách này.

![Panel chăm sóc khách trong khung chat](images/22-panel-cham-soc.png)

> Dòng **🔗 Cùng khách** cho biết khách này cũng nhắn với số Zalo khác của shop. Lần mua, ngày sinh, mã ưu đãi dùng chung giữa các hội thoại đó.

### 5.6 Xác nhận mã ưu đãi tại quầy

1. Vào **🎟 Mã ưu đãi**, tab **✅ Xác nhận mã**.
2. Nhập mã khách đưa (VD `ZPS-7KQ2MD`), bấm **Kiểm tra**. Hoặc bấm **Quét QR** rồi đưa mã QR của khách (trên điện thoại khách, phiếu in, poster khuyến mãi) vào khung camera: hệ thống tự đọc và kiểm tra luôn. Không bật được camera thì bấm **Chọn ảnh có mã QR** để chọn ảnh chụp mã. Màn hình hiện tên khách, ưu đãi, hạn dùng, trạng thái.
3. Nhập **tổng hoá đơn** (trước giảm) và ghi chú (số hoá đơn, dịch vụ). Hệ thống tính ngay **số tiền giảm** và **số khách phải trả**.
4. Bấm **Xác nhận dùng mã**.

![Xác nhận mã ưu đãi tại quầy](images/23-xac-nhan-ma.png)

Hệ thống tự từ chối mã **không đúng khách, đã dùng, hết hạn, đã huỷ**, hoặc hoá đơn **chưa đủ mức tối thiểu**. Tab **🧾 Đã xác nhận** liệt kê các mã bạn đã xác nhận trong ngày, kèm tổng tiền, để **đối soát cuối ca**.

> Quét QR cần mở SaleKit bằng địa chỉ **https://** và cho phép trang dùng **camera** (lần đầu trình duyệt hỏi). Trên điện thoại, camera sau được bật sẵn.

> Báo "Không tìm thấy mã" dù khách đưa đúng mã? Bạn chưa có quyền với khách đó. Nhờ quản trị viên bật quyền **Xác nhận mã ưu đãi** trên số Zalo của khách.

### 5.7 Làm việc với nhóm Zalo

Mở một **hội thoại nhóm** rồi mở **Thông tin hội thoại**. Phần **🫂 Nhóm Zalo** cho thấy số thành viên, vai trò của số Zalo shop trong nhóm và danh sách thành viên (👑 trưởng nhóm, ⭐ phó nhóm).

![Quản lý nhóm ngay trong khung chat](images/27-nhom-trong-chat.png)

Nếu bạn có quyền **Quản lý nhóm Zalo** và số Zalo là trưởng/phó nhóm:

- **+ Thêm người** theo số điện thoại.
- **Chờ duyệt**: duyệt hoặc từ chối người xin vào nhóm.
- Menu **⋯** cạnh thành viên: **💬 Nhắn riêng**, **làm phó nhóm** (chỉ trưởng nhóm), **xoá khỏi nhóm**, **chặn**.
- **⚙ Cài đặt**: đổi tên nhóm, chỉ trưởng/phó được nhắn, duyệt thành viên mới, bật/tắt **link mời**.
- **📜 Nhật ký thao tác** của nhóm.

---

### 5.8 Danh bạ

Vào **📇 Danh bạ** để xem bạn bè và nhóm Zalo của từng số Zalo bạn được dùng.

1. Chọn **số Zalo** ở hàng trên cùng (mỗi ô hiện số người, số nhóm và lần đồng bộ gần nhất).
2. Bấm **↻ Đồng bộ danh bạ** để lấy danh sách bạn bè mới nhất từ Zalo về. Quản trị viên đồng bộ thì danh sách **nhóm** cũng được cập nhật. Mỗi số chỉ đồng bộ được 1 lần mỗi phút; số Zalo phải đang kết nối.
3. Lọc theo loại: **Tất cả**, **Cá nhân**, **Nhóm**; và theo trạng thái: **Đã nhắn**, **Chưa nhắn**. Ô tìm kiếm tìm theo tên (và theo số điện thoại nếu bạn có quyền **Xem số điện thoại**).
4. Bấm **Nhắn tin** để mở hội thoại với người đó ngay trong SaleKit (chưa từng nhắn thì hệ thống tạo hội thoại mới). Với nhóm, bấm **Mở hội thoại**.

> - Bạn chỉ thấy danh bạ của các số Zalo mình được cấp quyền. Không có quyền **Xem số điện thoại** thì số bị che.
> - Nhân viên bấm **Nhắn tin** với người chưa ai phụ trách thì **tự nhận** người đó. Người đang do nhân viên khác phụ trách thì hiện *Người khác phụ trách*.
> - Nhân viên chỉ có quyền **chỉ xem** trên số Zalo đó thì không nhắn được từ danh bạ.
> - Ở mục **Nhóm**, nhân viên chỉ thấy các nhóm mình thấy ở **Tin nhắn**.

## 6. Quy trình mẫu

### 6.1 Lễ tân chia khách, sale chăm sóc

**Thiết lập một lần (quản trị viên):** tạo các phòng ban dưới đây (mục 4.3), cấp quyền cho phòng ban rồi thêm thành viên.

| Phòng ban | Số Zalo | Mẫu quyền |
|---|---|---|
| Lễ tân | Tất cả các số | Lễ tân / CSKH trực |
| Sale chi nhánh 1, Sale chi nhánh 2… | Số của chi nhánh đó | Sale / KTV |
| Kỹ thuật viên | Số của chi nhánh mình | Sale / KTV |
| Quản lý ca | Tất cả các số | Giám sát (chỉ xem) |

Nhân viên mới chỉ cần đưa vào đúng phòng ban là dùng được ngay.

**Hằng ngày:**

1. Khách mới nhắn tới → nằm ở mục **Chưa phân công**. Chỉ lễ tân (và quản trị viên) thấy.
2. Lễ tân chào khách, hỏi nhu cầu, rồi bấm **+ Giao cho…** để chọn sale phù hợp.
3. Khách xuất hiện ngay trong danh sách của sale. Sale tư vấn, ghi chú và đặt biệt danh.
4. Khi khách đến làm dịch vụ, giao thêm cho **kỹ thuật viên** để cùng chăm sóc sau điều trị.
5. Cuối ngày, quản lý lọc **Chưa trả lời** để kiểm tra khách nào bị bỏ sót.

![Lễ tân xem khách chưa phân công](images/10-le-tan-nhan-khach.png)

### 6.2 Kéo khách cũ quay lại

**Thiết lập một lần (quản trị viên):**

1. Tab **Dịch vụ & lần mua**: khai báo dịch vụ và **chu kỳ nhắc**; nhập lần mua cũ từ file CSV (xuất từ phần mềm bán hàng hoặc sổ sách).
2. Tab **Kịch bản**: bật 3 kịch bản cơ bản: **Chúc mừng sinh nhật** (kèm mã 15%), **Nhắc quay lại theo chu kỳ**, **Chuỗi chăm sóc sau mua** (D+1, D+7, D+30 kèm mã 10%).
3. Phân quyền **Xác nhận mã ưu đãi** cho thu ngân.

**Hằng ngày:**

1. Nhân viên **ghi nhận lần mua** và **ngày sinh** khi chăm sóc khách (hoặc để POS tự gửi).
2. Hệ thống tự nhắn đúng khách, đúng lúc, giãn nhịp an toàn. Khách trả lời thì nhân viên tiếp tục trò chuyện như bình thường.
3. Khách đến shop đưa mã: thu ngân **xác nhận mã**, hệ thống ghi lần mua và tính tiền giảm.
4. Cuối tháng, quản lý xem **Tổng quan** (tỉ lệ phản hồi, quay lại mua) và **Báo cáo mã ưu đãi** để giữ kịch bản hiệu quả, sửa kịch bản kém.

---

## 7. Câu hỏi thường gặp và xử lý sự cố

**Màn hình đăng nhập hiện thêm ô "Mã đơn vị"?**
Tên đăng nhập và mật khẩu của bạn trùng với một tài khoản ở cửa hàng khác, nên hệ thống cần biết bạn thuộc cửa hàng nào. Hỏi quản trị viên cửa hàng **mã đơn vị** rồi nhập vào ô đó. Sau khi vào được, đổi mật khẩu khác để lần sau không phải nhập mã.

**Bỏ một quyền riêng nhưng nhân viên vẫn còn quyền đó?**
Quyền có thể đến từ phòng ban của họ. Mở **Phân quyền** của nhân viên: dòng màu xanh lá trong ô số Zalo cho biết quyền nào đến từ phòng ban nào. Bỏ người đó khỏi phòng ban, hoặc sửa quyền của phòng ban.

**Đăng nhập báo "Đơn vị của bạn đang bị khoá"?**
Đơn vị đã bị Quản trị hệ thống tạm ngưng. Dữ liệu vẫn còn; liên hệ Quản trị hệ thống để mở khoá.

**Liên kết số Zalo báo số này đã thuộc đơn vị khác?**
Mỗi số Zalo chỉ dùng được trong **một** đơn vị. Số đã từng liên kết ở một đơn vị (kể cả đã gỡ liên kết) vẫn thuộc đơn vị đó, vì lịch sử khách và tin nhắn của số nằm ở đơn vị cũ. Cần chuyển số sang đơn vị khác thì nhờ **Quản trị hệ thống** chuyển (mục 3.2), lịch sử khách đi theo số.

**Khách đã nhắn trên Zalo nhưng SaleKit chưa hiện?**
SaleKit nhận tin ngay qua kết nối thường trực với Zalo. Nếu kết nối này rớt (mạng chập chờn, Zalo ngắt), hệ thống **tự kết nối lại** sau vài giây và **lấy lại các tin bị lỡ** (trong 48 giờ gần nhất). Trình duyệt cũng tự tải lại danh sách khi có mạng trở lại hoặc khi bạn quay lại tab SaleKit. Nếu chấm trạng thái của số Zalo không xanh quá vài phút, quản trị viên vào **Số Zalo** bấm **Kết nối lại**; nếu báo hết hạn thì liên kết lại bằng QR.

**Không thấy công tắc "AI trả lời" trong khung chat?**
Đơn vị chưa bật Trợ lý AI, hoặc đây là nhóm Zalo (AI chỉ trả lời chat 1-1). Công tắc mờ không gạt được nghĩa là chưa có khoá API, hoặc bạn không có quyền gửi tin cho khách này.

**Lấy danh mục sản phẩm Zalo báo lỗi?**
Danh mục sản phẩm chỉ có ở tài khoản **Zalo Business**; số Zalo cá nhân thường không có. Lấy từ số Zalo thì số đó phải đang kết nối. Nhập từ link thì kiểm tra link có dạng `https://catalog.zalo.me/?cid=…` và danh mục chưa bị ẩn. Zalo không công bố API cho danh mục, nên khi Zalo thay đổi, chức năng này có thể tạm hỏng; sản phẩm đã lấy trước đó vẫn được giữ.

**AI tự tắt trên một khách?**
Xem dòng lý do phía trên thanh Phụ trách, hoặc tab **Nhật ký** của trang Trợ lý AI. Hay gặp nhất: khách mặc cả / hỏi điều AI không có thông tin, câu trả lời chứa từ khoá cấm, lỗi khoá API (hết hạn mức hoặc khoá sai), hoặc AI đã trả lời quá số tin/giờ cho phép.

**Nhân viên đăng nhập nhưng không thấy khách nào?**
Kiểm tra: (1) nhân viên đã thuộc phòng ban có quyền, hoặc đã được cấp quyền riêng trên số Zalo chưa (cột **Số Zalo được dùng**); (2) nhân viên đã được giao khách nào chưa; (3) nếu cần thấy khách mới, đã bật quyền "Thấy khách chưa phân công" chưa.

**Số Zalo báo "Hết phiên"?**
Thường do chủ tài khoản đăng nhập **Zalo Web** (chat.zalo.me) ở trình duyệt khác, hoặc đăng xuất thiết bị lạ trong app Zalo. Vào **Số Zalo**, bấm **Liên kết lại** và quét QR.

**Khách có thấy tên nhân viên không?**
Không. Khách chỉ thấy tin nhắn đến từ số Zalo của shop. Tên nhân viên chỉ hiện trong hệ thống để quản lý.

**Tin tôi nhắn từ app Zalo trên điện thoại có hiện trong hệ thống không?**
Có. Tin đó hiện bên phải như tin shop gửi, không kèm tên nhân viên. Rê chuột lên tin sẽ thấy dòng “Gửi từ app Zalo trên điện thoại”.

**Hệ thống có tin nhắn cũ trước khi liên kết không?**
Chưa. Hệ thống lưu tin **từ lúc liên kết trở đi**.

**Tin tự động có gửi lúc nửa đêm không?**
Không. Hệ thống không gửi trong **giờ yên lặng** (mặc định 20:00 – 08:30); tin đến hạn sẽ chờ tới sáng.

**Khách đang nói chuyện với nhân viên thì có bị chen tin tự động không?**
Không. Khách hoặc nhân viên vừa nhắn trong 48 giờ thì tin tự động chưa gửi; khách nhắn lại thì tin đang chờ tự huỷ.

**Khách báo không muốn nhận tin nữa?**
Khách nhắn "dừng" là hệ thống tự ngưng. Nhân viên cũng có thể tick **Không nhận tin tự động** trong panel chăm sóc.

**Muốn dừng gấp mọi tin tự động?**
Vào **Cài đặt an toàn**, tắt công tắc **Đang BẬT gửi tin tự động**.

**Thu ngân xác nhận nhầm mã?**
Quản trị viên mở mã trong **Danh sách mã** → **Chi tiết** → **↩️ Hoàn tác lần dùng**.

**Gửi được ảnh, file không?**
Được. Trong khung chat bấm nút ảnh hoặc tệp để gửi (ảnh JPG, PNG, GIF, WEBP tối đa 10 MB; tệp tối đa 25 MB). Cần quyền **Gửi tin** trên số Zalo đó.

## 8. Lưu ý an toàn

- Kết nối Zalo cá nhân dùng **công nghệ không chính thức** (giả lập Zalo Web). Zalo có thể hạn chế tài khoản nếu **gửi tin hàng loạt hoặc quá nhanh**. Hãy nhắn tin như cách bạn vẫn nhắn bình thường.
- Không chụp hay gửi **mã QR liên kết** cho người ngoài.
- Mỗi nhân viên dùng **tài khoản riêng**, không dùng chung mật khẩu. Khi nhân viên nghỉ: **bàn giao khách trước, rồi khoá tài khoản**.
- Chỉ bật **"Xem số điện thoại"** cho người thực sự cần, để hạn chế rủi ro lộ dữ liệu khách hàng.
- Giữ các **giới hạn an toàn** mặc định của tin tự động và gửi vào nhóm. Viết nhiều biến thể nội dung; không gửi cùng một câu cho hàng trăm khách.
- Chỉ nhắn tự động cho khách **đã từng nhắn với shop**, và tôn trọng khách xin dừng nhận tin.
